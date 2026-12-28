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

const logoutRoom = vi.fn();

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
  useMeetings: () => ({ meetings: [meeting], loading: false, error: null, reload: vi.fn(), updateMeeting: vi.fn(), updateActiveAgenda: vi.fn(), patchLocal: vi.fn() }),
}));
vi.mock("@/context/UserContext", () => ({ useCurrentUser: () => ({ currentUser: user, signOut: vi.fn() }) }));
vi.mock("@/lib/authz", () => ({ can: () => true }));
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

beforeEach(async () => {
  logoutRoom.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const params = Promise.resolve({ id: meeting.id });
  await act(async () => {
    root.render(<Suspense><LiveMeetingRoomPage params={params} /></Suspense>);
  });
  act(() => host.querySelector("button")!.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(button("ปิดไมค์")).not.toBeNull();
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("ห้องประชุมระหว่างแชร์เอกสาร", () => {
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
});
