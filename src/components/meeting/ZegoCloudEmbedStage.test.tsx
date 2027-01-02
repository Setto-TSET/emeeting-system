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
import { ZegoCloudEmbedStage, bestColumns, pickSpeaker } from "./ZegoCloudEmbedStage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ไม่มี ResizeObserver และไม่คำนวณ layout อยู่แล้ว
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const createStream = vi.fn<() => Promise<MediaStream>>();
// event ที่ engine ลงทะเบียนรับจาก SDK — เทสต์ยิงเองเพื่อจำลองคนอื่นในห้อง
const sdkEvents: Record<string, (...args: unknown[]) => unknown> = {};

vi.mock("zego-express-engine-webrtc", () => ({
  ZegoExpressEngine: class {
    checkSystemRequirements = async () => ({ webRTC: true });
    loginRoom = async () => true;
    createStream = () => createStream();
    startPublishingStream = async () => true;
    mutePublishStreamAudio() {}
    mutePublishStreamVideo() {}
    setSoundLevelDelegate() {}
    on(event: string, cb: (...args: unknown[]) => unknown) {
      sdkEvents[event] = cb;
    }
    startPlayingStream = async () => ({}) as MediaStream;
    stopPlayingStream() {}
    stopPublishingStream() {}
    destroyStream() {}
    logoutRoom() {}
    destroyEngine() {}
  },
}));

const credential = { token: "t", providerRoomId: "room-1", appId: 1, serverUrl: "wss://test" };
const meeting = { id: "MT-1", name: "ทดสอบ" } as Meeting;

let host: HTMLDivElement;
let slot: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  host = document.createElement("div");
  slot = document.createElement("div");
  document.body.append(host, slot);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  slot.remove();
  vi.restoreAllMocks();
});

// ปุ่มไมค์/กล้องวาดลงแถบปุ่มของหน้าห้อง ไม่ได้อยู่ในเวที
const button = (label: string) => slot.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const mainTile = () => host.querySelector("[data-main-tile]");

const stage = (props: Partial<React.ComponentProps<typeof ZegoCloudEmbedStage>> = {}) => (
  <ZegoCloudEmbedStage
    meeting={meeting}
    isHost={false}
    onLeave={() => {}}
    credential={credential}
    userId="U-1"
    displayName="ผู้ใช้ทดสอบ"
    controlsSlot={slot}
    {...props}
  />
);

async function joinRoom(props?: Parameters<typeof stage>[0]) {
  await act(async () => root.render(stage(props)));
  // act ต้องอยู่ในรอบการรอ — state ที่ตั้งระหว่าง act จะลง DOM ตอน act จบเท่านั้น
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.textContent).not.toContain("กำลังเข้าห้องประชุม");
  });
}

const othersJoin = (...names: string[]) =>
  act(async () => {
    await sdkEvents.roomStreamUpdate("room-1", "ADD", names.map((n) => ({ streamID: `s-${n}`, user: { userID: n, userName: n } })));
  });
const soundLevels = (levels: Record<string, number>) =>
  act(() => void sdkEvents.soundLevelUpdate(Object.entries(levels).map(([n, soundLevel]) => ({ streamID: `s-${n}`, soundLevel }))));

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

  it("ไม่แสดงชื่อผู้ให้บริการวิดีโอให้ผู้ใช้เห็น", async () => {
    createStream.mockResolvedValue({} as MediaStream);
    await joinRoom();
    expect(host.textContent).not.toMatch(/zego/i);
  });

  it("คนที่ยกมืออยู่ เห็นมือบนช่องภาพของคนนั้น", async () => {
    createStream.mockResolvedValue({} as MediaStream);
    await joinRoom({ raisedUserIds: ["สุดา"] });
    await othersJoin("สมชาย", "สุดา");
    const hands = [...host.querySelectorAll('[aria-label="ยกมืออยู่"]')];
    expect(hands.map((h) => h.parentElement!.title)).toEqual(["สุดา"]);
  });

  it("มุมมองผู้พูด ขยายคนที่กำลังพูด และสลับคนโดยไม่โหลดวิดีโอใหม่", async () => {
    createStream.mockResolvedValue({} as MediaStream);
    await joinRoom({ speakerView: true });
    await othersJoin("สมชาย", "สุดา");
    const videos = [...host.querySelectorAll("video")];

    soundLevels({ สุดา: 40 });
    expect(mainTile()?.getAttribute("title")).toBe("สุดา");
    soundLevels({ สุดา: 0, สมชาย: 40 });
    expect(mainTile()?.getAttribute("title")).toBe("สมชาย");

    await act(async () => root.render(stage({ speakerView: false })));
    expect(mainTile()).toBeNull();
    expect([...host.querySelectorAll("video")]).toEqual(videos);
  });
});

describe("pickSpeaker", () => {
  const tile = (id: string, isLocal = false) => ({ id, isLocal }) as Parameters<typeof pickSpeaker>[1][number];
  const tiles = [tile("me", true), tile("a"), tile("b")];
  it.each([
    ["ยังไม่มีใครพูด ใช้คนอื่นคนแรก", null, {}, "a"],
    ["คนดังสุดได้ภาพใหญ่", null, { a: 20, b: 50 }, "b"],
    ["พูดแทรกไม่แย่งภาพ ถ้าคนเดิมยังพูดอยู่", "a", { a: 20, b: 50 }, "a"],
    ["คนเดิมเงียบแล้วค่อยสลับ", "a", { a: 2, b: 50 }, "b"],
    ["ทุกคนเงียบ ค้างคนล่าสุดไว้", "b", { a: 2, b: 2 }, "b"],
    ["ตัวเองพูด ไม่ขึ้นภาพตัวเอง", "a", { me: 90 }, "a"],
    ["คนเดิมออกจากห้องแล้ว", "gone", {}, "a"],
  ])("%s", (_name, current, levels, expected) => {
    expect(pickSpeaker(current, tiles, levels as Record<string, number>)).toBe(expected);
  });
  it("อยู่คนเดียวก็เห็นตัวเอง", () => expect(pickSpeaker(null, [tile("me", true)], {})).toBe("me"));
});

describe("bestColumns", () => {
  it.each([
    ["มือถือแนวตั้ง 2 คน ซ้อนกัน", 2, 357 / 300, 1],
    ["มือถือแนวตั้ง 4 คน", 4, 357 / 300, 2],
    ["มือถือแนวตั้ง 9 คน", 9, 357 / 300, 3],
    ["iPad แนวตั้ง 4 คน ซ้อนกัน", 4, 466 / 800, 1],
    ["คอมฯ 1 คน เต็มเวที", 1, 948 / 457, 1],
    ["คอมฯ 2 คน วางข้างกัน", 2, 948 / 457, 2],
    ["คอมฯ 9 คน", 9, 948 / 457, 3],
    ["จอแนวนอนเตี้ย 3 คน แถวเดียว", 3, 600 / 110, 3],
  ])("%s", (_name, count, aspect, expected) => {
    expect(bestColumns(count, aspect)).toBe(expected);
  });
});
