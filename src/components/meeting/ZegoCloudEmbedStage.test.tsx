// src/components/meeting/ZegoCloudEmbedStage.test.tsx
//
// ใช้ engine จริง (services/video/zego) แล้วจำลองแค่ SDK ของ ZegoCloud เพราะบั๊กที่กันไว้อยู่ตรง
// รอยต่อระหว่าง engine กับหน้าจอ: engine แจ้งว่าไมค์ใช้ไม่ได้ก่อนที่หน้าจอจะลงทะเบียนรับ
// ข้อความจึงหาย และปุ่มไมค์ค้างว่าเปิดอยู่ทั้งที่ไม่มีเสียงส่งออกไป
"use client";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Meeting } from "@/data";
// หน้าจอโหลด engine แบบ dynamic — โหลดไว้ก่อนเพื่อให้ mount จบภายใน act
import "@/services/video/zego";
import { ZegoCloudEmbedStage } from "./ZegoCloudEmbedStage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createStream = vi.fn<() => Promise<MediaStream>>();

vi.mock("zego-express-engine-webrtc", () => ({
  ZegoExpressEngine: class {
    checkSystemRequirements = async () => ({ webRTC: true });
    loginRoom = async () => true;
    createStream = () => createStream();
    startPublishingStream = async () => true;
    mutePublishStreamAudio() {}
    mutePublishStreamVideo() {}
    setSoundLevelDelegate() {}
    on() {}
    stopPublishingStream() {}
    destroyStream() {}
    logoutRoom() {}
    destroyEngine() {}
  },
}));

const credential = { token: "t", providerRoomId: "room-1", appId: 1, serverUrl: "wss://test" };
const meeting = { id: "MT-1", name: "ทดสอบ" } as Meeting;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

async function joinRoom() {
  await act(async () => {
    root.render(
      <ZegoCloudEmbedStage
        meeting={meeting}
        isHost={false}
        onLeave={() => {}}
        credential={credential}
        userId="U-1"
        displayName="ผู้ใช้ทดสอบ"
      />
    );
  });
  // act ต้องอยู่ในรอบการรอ — state ที่ตั้งระหว่าง act จะลง DOM ตอน act จบเท่านั้น
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.textContent).not.toContain("กำลังเชื่อมต่อ");
  });
}

describe("ZegoCloudEmbedStage", () => {
  describe("เมื่อผู้ใช้ไม่อนุญาตไมค์และกล้อง", () => {
    beforeEach(() => {
      // รูปแบบ error จริงของ SDK — plain object ไม่มี name ให้เช็ค
      createStream.mockRejectedValue({ code: 1103064, msg: "NotAllowedError: get device not allowed" });
    });

    it("ขึ้นข้อความเตือนพร้อมวิธีแก้", async () => {
      await joinRoom();
      expect(host.querySelector('[role="alert"]')?.textContent ?? "").toContain("เบราว์เซอร์ไม่อนุญาตให้ใช้ไมค์/กล้อง");
    });

    it.each(["เปิดไมค์", "เปิดกล้อง"])("กดปุ่ม%sแล้วยังบอกวิธีแก้เดิม ไม่ใช่บอกว่าเครื่องไม่มีอุปกรณ์", async (label) => {
      await joinRoom();
      act(() => button(label)!.click());
      expect(host.querySelector('[role="alert"]')?.textContent ?? "").toContain("เบราว์เซอร์ไม่อนุญาตให้ใช้ไมค์/กล้อง");
    });

    it("แสดงปุ่มไมค์เป็นปิด และกดแล้วไม่กลายเป็นเปิด", async () => {
      await joinRoom();
      expect(button("ปิดไมค์")).toBeNull();
      act(() => button("เปิดไมค์")!.click());
      expect(button("ปิดไมค์")).toBeNull();
      expect(button("เปิดไมค์")).not.toBeNull();
    });
  });

  it("เมื่อไมค์ใช้ได้ ปุ่มแสดงว่าเปิดอยู่ และกดสลับปิด/เปิดได้", async () => {
    createStream.mockResolvedValue({} as MediaStream);
    await joinRoom();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    act(() => button("ปิดไมค์")!.click());
    act(() => button("เปิดไมค์")!.click());
    expect(button("ปิดไมค์")).not.toBeNull();
  });
});
