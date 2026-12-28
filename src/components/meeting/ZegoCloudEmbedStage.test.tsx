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

type StreamSource = { camera?: object; screen?: boolean };
type RemoteStream = { streamID: string; user: { userID: string; userName: string } };

const createStream = vi.fn<(source?: StreamSource) => Promise<MediaStream>>();
const startPublishingStream = vi.fn<(streamID: string, stream: MediaStream) => boolean>();
const stopPublishingStream = vi.fn<(streamID: string) => void>();
const destroyStream = vi.fn<(stream: MediaStream) => void>();

// event ที่ SDK ยิงเข้ามา — on() เก็บ handler ไว้ให้ test เรียกเอง
let handlers: Record<string, (...args: never[]) => void> = {};
const emit = (event: string, ...args: unknown[]) => act(async () => handlers[event]?.(...(args as never[])));
/** คนที่ส่งภาพอยู่ในห้องก่อนเราเข้า — SDK แจ้งทันทีที่ login สำเร็จ ครั้งเดียว */
let alreadyInRoom: RemoteStream[] = [];

vi.mock("zego-express-engine-webrtc", () => ({
  ZegoExpressEngine: class {
    checkSystemRequirements = async () => ({ webRTC: true });
    loginRoom = async () => {
      if (alreadyInRoom.length) handlers.roomStreamUpdate?.(...(["room-1", "ADD", alreadyInRoom] as never[]));
      return true;
    };
    createStream = createStream;
    startPublishingStream = startPublishingStream;
    startPlayingStream = async () => ({}) as MediaStream;
    stopPlayingStream() {}
    mutePublishStreamAudio() {}
    mutePublishStreamVideo() {}
    setSoundLevelDelegate() {}
    on(event: string, handler: (...args: never[]) => void) {
      handlers[event] = handler;
    }
    stopPublishingStream = stopPublishingStream;
    destroyStream = destroyStream;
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
  vi.clearAllMocks();
  startPublishingStream.mockReturnValue(true);
  handlers = {};
  alreadyInRoom = [];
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

const renderStage = (props: Partial<Parameters<typeof ZegoCloudEmbedStage>[0]> = {}) =>
  act(async () => {
    root.render(
      <ZegoCloudEmbedStage
        meeting={meeting}
        isHost={false}
        onLeave={() => {}}
        credential={credential}
        userId="U-1"
        displayName="ผู้ใช้ทดสอบ"
        {...props}
      />
    );
  });

async function joinRoom(props: Parameters<typeof renderStage>[0] = {}) {
  await renderStage(props);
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

  it("เข้าห้องทีหลัง ยังเห็นคนที่ส่งภาพอยู่ก่อนแล้ว", async () => {
    createStream.mockResolvedValue({} as MediaStream);
    alreadyInRoom = [{ streamID: "stream_room-1_U-2_1", user: { userID: "U-2", userName: "คนมาก่อน" } }];
    await joinRoom();
    expect(host.textContent).toContain("คนมาก่อน");
  });

  describe("แชร์หน้าจอ", () => {
    const cameraStream = { kind: "camera" } as unknown as MediaStream;
    const stopTrack = vi.fn();
    const screenStream = { kind: "screen", getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;

    const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? "";
    /** <video> ที่กำลังเล่นสตรีมนี้อยู่ */
    const videosOf = (stream: MediaStream) => [...host.querySelectorAll("video")].filter((v) => v.srcObject === stream);
    const publishedIds = () => startPublishingStream.mock.calls.map(([id]) => id);
    const click = (label: string) => act(async () => button(label)!.click());

    async function shareAsHost() {
      await joinRoom({ isHost: true });
      await click("แชร์หน้าจอ");
      const [cameraId, screenId] = publishedIds();
      return { cameraId, screenId };
    }

    function expectOnlyScreenStopped({ cameraId, screenId }: { cameraId: string; screenId: string }) {
      expect(stopPublishingStream).toHaveBeenCalledWith(screenId);
      expect(stopPublishingStream).not.toHaveBeenCalledWith(cameraId);
      expect(destroyStream).toHaveBeenCalledWith(screenStream);
      expect(destroyStream).not.toHaveBeenCalledWith(cameraStream);
      expect(videosOf(screenStream)).toHaveLength(0);
      expect(videosOf(cameraStream)).toHaveLength(1);
    }

    beforeEach(() => {
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia() {} } });
      createStream.mockImplementation(async (source) => (source?.screen ? screenStream : cameraStream));
    });
    afterEach(() => {
      Reflect.deleteProperty(navigator, "mediaDevices");
    });

    describe("ปุ่มแชร์หน้าจอ", () => {
      it("โฮสต์เห็นปุ่ม", async () => {
        await joinRoom({ isHost: true });
        expect(button("แชร์หน้าจอ")).not.toBeNull();
      });

      it("ผู้เข้าร่วมที่ไม่ใช่โฮสต์ไม่เห็นปุ่ม", async () => {
        await joinRoom({ isHost: false });
        expect(button("แชร์หน้าจอ")).toBeNull();
      });

      it("ซ่อนเมื่อเบราว์เซอร์จับหน้าจอไม่ได้ เช่นบนมือถือ", async () => {
        Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
        await joinRoom({ isHost: true });
        expect(button("แชร์หน้าจอ")).toBeNull();
      });

      it("ซ่อนระหว่างแชร์เอกสาร", async () => {
        await joinRoom({ isHost: true, compact: true });
        expect(button("แชร์หน้าจอ")).toBeNull();
      });
    });

    it("ส่งจอเป็นสตรีมที่สอง โดยกล้องและไมค์ยังส่งอยู่เหมือนเดิม", async () => {
      const { cameraId, screenId } = await shareAsHost();
      expect(startPublishingStream.mock.calls).toEqual([
        [cameraId, cameraStream],
        [screenId, screenStream],
      ]);
      expect(screenId).not.toBe(cameraId);
      expect(stopPublishingStream).not.toHaveBeenCalled();
      expect(destroyStream).not.toHaveBeenCalled();
      expect(button("หยุดแชร์หน้าจอ")).not.toBeNull();
      expect(button("ปิดไมค์")).not.toBeNull();
    });

    it("ไม่นับจอที่แชร์เป็นคนในห้อง", async () => {
      await shareAsHost();
      expect(host.textContent).toContain("ในห้อง 1 คน");
    });

    it("กดปุ่มหยุดแล้วเลิกส่งเฉพาะจอ และแชร์ใหม่ได้", async () => {
      const ids = await shareAsHost();
      await click("หยุดแชร์หน้าจอ");
      expectOnlyScreenStopped(ids);
      await click("แชร์หน้าจอ");
      expect(button("หยุดแชร์หน้าจอ")).not.toBeNull();
    });

    it("กดหยุดจากแถบของเบราว์เซอร์แล้วเลิกส่งเฉพาะจอ", async () => {
      const ids = await shareAsHost();
      await emit("screenSharingEnded", screenStream);
      expectOnlyScreenStopped(ids);
      expect(button("แชร์หน้าจอ")).not.toBeNull();
    });

    it("เริ่มแชร์เอกสารแล้วเลิกส่งเฉพาะจอ", async () => {
      const ids = await shareAsHost();
      await renderStage({ isHost: true, compact: true });
      expectOnlyScreenStopped(ids);
    });

    it("เซิร์ฟเวอร์ไม่รับสตรีมจอ ต้องไม่ค้างว่ากำลังแชร์อยู่", async () => {
      const ids = await shareAsHost();
      await emit("publisherStateUpdate", { state: "NO_PUBLISH", streamID: ids.screenId, errorCode: 1003020 });
      expectOnlyScreenStopped(ids);
      expect(alertText()).not.toBe("");
    });

    it("SDK ไม่ยอมส่งสตรีมจอ ต้องบอกผู้ใช้และเลิกจับจอ", async () => {
      await joinRoom({ isHost: true });
      startPublishingStream.mockReturnValueOnce(false);
      await click("แชร์หน้าจอ");
      expect(alertText()).toContain("แชร์หน้าจอไม่สำเร็จ");
      expect(destroyStream).toHaveBeenCalledWith(screenStream);
      expect(button("แชร์หน้าจอ")).not.toBeNull();
    });

    it.each([
      ["กดออกจากห้อง", () => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("ออกจากห้อง"))!.click())],
      ["หน้าห้องถูกถอดออก", () => act(async () => root.render(null))],
    ])("%sแล้วเลิกจับหน้าจอ", async (_name, leave) => {
      const { screenId } = await shareAsHost();
      await leave();
      expect(stopPublishingStream).toHaveBeenCalledWith(screenId);
      expect(destroyStream).toHaveBeenCalledWith(screenStream);
    });

    it("ออกจากห้องระหว่างหน้าต่างเลือกจอยังเปิดอยู่ แล้วเพิ่งเลือกจอ ต้องเลิกจับจอทันที", async () => {
      let pickScreen!: (stream: MediaStream) => void;
      await joinRoom({ isHost: true });
      createStream.mockReturnValueOnce(new Promise((resolve) => (pickScreen = resolve)));
      await click("แชร์หน้าจอ");
      await act(async () => root.render(null));
      await act(async () => pickScreen(screenStream));
      expect(stopTrack).toHaveBeenCalled();
      expect(publishedIds()).toHaveLength(1);
    });

    it("กดปุ่มซ้ำระหว่างหน้าต่างเลือกจอเปิดอยู่ ไม่เปิดหน้าต่างซ้อน", async () => {
      await joinRoom({ isHost: true });
      createStream.mockClear();
      createStream.mockReturnValue(new Promise(() => {}));
      await click("แชร์หน้าจอ");
      await click("แชร์หน้าจอ");
      expect(createStream).toHaveBeenCalledTimes(1);
    });

    // รูปแบบ error จริงของ SDK: Chrome/Edge ได้ code เฉพาะ ส่วน Firefox/Safari ได้ข้อความของเบราว์เซอร์ห่อมา
    it.each([
      ["Chrome", { code: 1103042, msg: "screen canceled" }],
      ["Firefox", { code: 1103010, msg: "screen fail NotAllowedError: The request is not allowed by the user agent" }],
    ])("ยกเลิกหน้าต่างเลือกจอใน %s ไม่ขึ้นข้อผิดพลาด และกดแชร์ใหม่ได้", async (_browser, cancelled) => {
      await joinRoom({ isHost: true });
      createStream.mockRejectedValueOnce(cancelled);
      await click("แชร์หน้าจอ");
      expect(alertText()).toBe("");
      await click("แชร์หน้าจอ");
      expect(button("หยุดแชร์หน้าจอ")).not.toBeNull();
    });

    it("ระบบปฏิบัติการไม่ให้จับหน้าจอ ต้องบอกผู้ใช้", async () => {
      await joinRoom({ isHost: true });
      createStream.mockRejectedValueOnce({ code: 1103010, msg: "screen fail NotAllowedError: Permission denied by system" });
      await click("แชร์หน้าจอ");
      expect(alertText()).toContain("แชร์หน้าจอไม่สำเร็จ");
      expect(button("แชร์หน้าจอ")).not.toBeNull();
    });

    it("คนอื่นเห็นจอเป็นภาพใหญ่เต็มสัดส่วน ไม่กลับด้าน ส่วนช่องอื่นย่อเป็นแถบเล็ก", async () => {
      // ใช้ streamID ที่โฮสต์ส่งจริง เพื่อพิสูจน์ว่าอีกฝั่งแยกจอออกจากกล้องได้
      const ids = await shareAsHost();
      await act(async () => root.render(null));

      const sender = { userID: "U-9", userName: "ผู้แชร์" };
      await joinRoom({ userId: "U-2", displayName: "ผู้ชม" });
      await emit("roomStreamUpdate", "room-1", "ADD", [
        { streamID: ids.cameraId, user: sender },
        { streamID: ids.screenId, user: sender },
      ]);

      const big = [...host.querySelectorAll("video")].filter((v) => v.className.includes("object-contain"));
      expect(big).toHaveLength(1);
      expect(big[0].className).not.toContain("scale-x");
      expect(big[0].closest("[title]")!.getAttribute("title")).toBe("หน้าจอของ ผู้แชร์");
      expect(big[0].closest("[title]")!.className).not.toContain("w-16");
      const small = [...host.querySelectorAll("video")].filter((v) => v !== big[0]).map((v) => v.closest("[title]")!);
      expect(small.map((t) => t.getAttribute("title"))).toEqual(["ผู้ชม", "ผู้แชร์"]);
      for (const tile of small) expect(tile.className).toContain("w-16");
    });
  });
});
