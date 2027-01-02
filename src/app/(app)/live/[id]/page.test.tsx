// src/app/(app)/live/[id]/page.test.tsx
//
// การแชร์เอกสารต้องไม่ทำให้สายหลุด: เดิมหน้าห้องสลับเวทีวิดีโอออกแล้ววางเอกสารแทน
// เวทีจึง unmount และ logout ออกจากห้อง ทุกคนไม่ได้ยินกันจนกว่าจะหยุดแชร์
// แล้วพอกลับเข้ามาไมค์ก็เปิดเอง แม้เจ้าตัวปิดไว้ก่อนหน้า
"use client";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Meeting } from "@/data";
// หน้าจอโหลด engine แบบ dynamic — โหลดไว้ก่อนเพื่อให้ mount จบภายใน act
import "@/services/video/zego";
import LiveMeetingRoomPage from "./page";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ไม่มี ResizeObserver และไม่คำนวณ layout อยู่แล้ว
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const logoutRoom = vi.fn();
const updateMeeting = vi.fn(async () => true);
let isManager = true;

vi.mock("zego-express-engine-webrtc", () => ({
  ZegoExpressEngine: class {
    checkSystemRequirements = async () => ({ webRTC: true });
    loginRoom = async () => true;
    createStream = async () => ({}) as MediaStream;
    startPublishingStream = async () => true;
    mutePublishStreamAudio() {}
    mutePublishStreamVideo() {}
    setSoundLevelDelegate() {}
    on() {}
    stopPublishingStream() {}
    destroyStream() {}
    logoutRoom = logoutRoom;
    destroyEngine() {}
  },
}));

const user = { id: "U-1", name: "นาย ทดสอบ ระบบ", position: "เลขานุการ", department: "-", email: "-", systemRole: "secretary" };
const meeting = {
  id: "MT-1",
  name: "ทดสอบ",
  location: "ห้อง 801",
  status: "in_progress",
  organizer: user.name,
  organizerId: user.id,
  conferenceProvider: "zegocloud",
  participants: [],
  agenda: [],
  files: [{ id: "F-1", name: "วาระ.pdf", description: "", size: "1 MB", uploadedBy: user.name, visibility: "public", mimeType: "application/pdf" }],
} as unknown as Meeting;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/context/MeetingContext", () => ({
  useMeetings: () => ({ meetings: [meeting], loading: false, error: null, reload: vi.fn(), updateMeeting, updateActiveAgenda: vi.fn(), patchLocal: vi.fn() }),
}));
vi.mock("@/context/UserContext", () => ({ useCurrentUser: () => ({ currentUser: user, signOut: vi.fn() }) }));
vi.mock("@/lib/authz", () => ({ can: (_user: unknown, action: string) => action === "meeting.join" || isManager }));
vi.mock("@/data", async (original) => ({ ...(await original<typeof import("@/data")>()), canViewFile: () => true }));
vi.mock("@/services/credentials", () => ({
  requestVideoCredential: async () => ({
    ok: true,
    credential: { token: "t", providerRoomId: "room-1", appId: 1, serverUrl: "wss://test", userId: user.id },
  }),
}));
vi.mock("@/services/rooms/snapshot", () => ({ fetchRoomSnapshot: async () => ({ failed: false, raisedHands: [], docShare: null }) }));
vi.mock("@/context/RoomSignalingContext", () => ({ RoomSignalingProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/meeting/VotePanel", () => ({ VotePanel: () => null }));

// สัญญาณ "โฮสต์แชร์ไฟล์" ที่มาจาก server — จับ setter ที่ bridge ได้รับมาเรียกเอง
let receiveDocShare: (fileId: string | null) => void;
vi.mock("./RoomSignalBridge", () => ({
  RoomSignalBridge: (props: { setSharedFileId: (id: string | null) => void }) => {
    receiveDocShare = props.setSharedFileId;
    return null;
  },
}));
vi.mock("@/components/meeting/ConfidentialityGate", () => ({
  ConfidentialityGate: ({ onAccepted }: { onAccepted: () => void }) => <button onClick={onAccepted}>ยอมรับ</button>,
}));

let host: HTMLDivElement;
let root: Root;

const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const room = () => <Suspense><LiveMeetingRoomPage params={params} /></Suspense>;
let params: Promise<{ id: string }>;

async function enterRoom() {
  params = Promise.resolve({ id: meeting.id });
  await act(async () => root.render(room()));
  act(() => host.querySelector("button")!.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(button("ปิดไมค์")).not.toBeNull();
  });
}

beforeEach(() => {
  logoutRoom.mockClear();
  updateMeeting.mockClear();
  isManager = true;
  meeting.chatMessages = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("ห้องประชุมระหว่างแชร์เอกสาร", () => {
  beforeEach(enterRoom);

  it("ยังอยู่ในสาย และยังมีปุ่มไมค์ให้กด", () => {
    act(() => receiveDocShare("F-1"));
    expect(host.textContent).toContain("กำลังแชร์เอกสาร");
    expect(logoutRoom).not.toHaveBeenCalled();
    expect(button("ปิดไมค์")).not.toBeNull();
  });

  it("ปิดไมค์ไว้ก่อนแชร์ พอหยุดแชร์ไมค์ยังปิดอยู่", async () => {
    act(() => button("ปิดไมค์")!.click());
    act(() => receiveDocShare("F-1"));
    await act(async () => receiveDocShare(null));
    expect(logoutRoom).not.toHaveBeenCalled();
    expect(button("เปิดไมค์")).not.toBeNull();
  });

  it("อ่านเอกสารเต็มจอแล้วยังปิดไมค์ได้ โดยไม่ต้องปิดเอกสารก่อน", () => {
    act(() => receiveDocShare("F-1"));
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("เต็มจอ"))!.click());
    expect(button("ปิดเอกสาร")).not.toBeNull();
    // jsdom ไม่คำนวณ layout — เช็คว่าแถบปุ่มอยู่เหนือเอกสาร (z-2000) จริง
    expect(button("ปิดไมค์")!.closest(".z-\\[2001\\]")).not.toBeNull();
    act(() => button("ปิดไมค์")!.click());
    expect(button("เปิดไมค์")).not.toBeNull();
    expect(logoutRoom).not.toHaveBeenCalled();
  });
});

describe("แถบปุ่มแบบ Zoom", () => {
  const panelTitle = () => host.querySelector("aside h3")?.textContent ?? null;
  // เมนูของ radix เปิดด้วย pointer event ที่ jsdom ไม่มีครบ — เปิดด้วยคีย์บอร์ดแทน
  const openMenu = (label: string) =>
    act(() => void button(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const menuItem = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes(text));

  it("ทุกปุ่มมีชื่อเขียนใต้ไอคอน ไม่ใช่มีแต่ไอคอน", async () => {
    await enterRoom();
    for (const label of ["ปิดไมค์", "เปิดกล้อง", "ผู้เข้าร่วม", "แชท", "วาระ", "เอกสาร", "โหวต", "ยกมือ", "คำบรรยาย"]) {
      expect([...host.querySelectorAll("footer button")].some((b) => b.textContent?.includes(label)), label).toBe(true);
    }
  });

  it("กดแชทแล้วแผงเปิด กดซ้ำแล้วปิด โดยยังอยู่ในสาย", async () => {
    await enterRoom();
    act(() => button("แชท")!.click());
    expect(panelTitle()).toBe("แชท");
    expect(button("แชท")!.getAttribute("aria-pressed")).toBe("true");
    act(() => button("แชท")!.click());
    expect(panelTitle()).toBeNull();
    expect(logoutRoom).not.toHaveBeenCalled();
  });

  it("ปิดแผงแชทอยู่ มีข้อความใหม่แล้วขึ้นจำนวนที่ยังไม่อ่าน เปิดดูแล้วหายไป", async () => {
    meeting.chatMessages = [{ id: "C-1", sender: "ก", text: "ก่อนเข้าห้อง", time: "09:00" }];
    await enterRoom();
    expect(button("แชท")).not.toBeNull();
    meeting.chatMessages = [...meeting.chatMessages, { id: "C-2", sender: "ก", text: "ใหม่", time: "09:01" }];
    await act(async () => root.render(room()));
    expect(button("แชท 1")).not.toBeNull();
    act(() => button("แชท 1")!.click());
    expect(button("แชท")).not.toBeNull();
  });

  it("ผู้จัดกดจบ แล้วเลือกออกคนเดียวได้ โดยประชุมไม่จบ", async () => {
    await enterRoom();
    openMenu("จบหรือออกจากการประชุม");
    expect(updateMeeting).not.toHaveBeenCalled();
    await act(async () => menuItem("ออกจากห้อง")!.click());
    expect(updateMeeting).not.toHaveBeenCalled();
  });

  it("ผู้จัดเลือกจบสำหรับทุกคนได้", async () => {
    await enterRoom();
    openMenu("จบหรือออกจากการประชุม");
    await act(async () => menuItem("จบการประชุมสำหรับทุกคน")!.click());
    expect(updateMeeting).toHaveBeenCalledWith("MT-1", { status: "waiting_endorse" });
  });

  it("ผู้เข้าร่วมเห็นแค่ปุ่มออก", async () => {
    isManager = false;
    await enterRoom();
    expect(button("ออกจากห้องประชุม")).not.toBeNull();
    expect(button("จบหรือออกจากการประชุม")).toBeNull();
  });

  it("สลับมุมมองผู้พูดกับแกลเลอรีได้", async () => {
    await enterRoom();
    act(() => button("มุมมองผู้พูด")!.click());
    expect(button("มุมมองแกลเลอรี")).not.toBeNull();
    act(() => button("มุมมองแกลเลอรี")!.click());
    expect(button("มุมมองผู้พูด")).not.toBeNull();
  });

  it("เต็มจอใช้ของเบราว์เซอร์ และปุ่มเปลี่ยนตามเมื่อกด Esc ออก", async () => {
    const doc = document as unknown as { fullscreenEnabled: boolean; fullscreenElement: Element | null };
    const change = (el: Element | null) => act(() => { doc.fullscreenElement = el; document.dispatchEvent(new Event("fullscreenchange")); });
    Object.defineProperty(document, "fullscreenElement", { value: null, writable: true, configurable: true });
    doc.fullscreenEnabled = true;
    document.documentElement.requestFullscreen = vi.fn(async () => {});
    document.exitFullscreen = vi.fn(async () => {});

    await enterRoom();
    act(() => button("เต็มจอ")!.click());
    expect(document.documentElement.requestFullscreen).toHaveBeenCalled();
    change(document.documentElement);
    expect(button("ออกจากเต็มจอ")).not.toBeNull();
    change(null);
    expect(button("เต็มจอ")).not.toBeNull();
  });
});
