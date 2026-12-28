// src/components/meeting/DocumentPreview.test.tsx
//
// ตัวอ่านเอกสารซ่อนเนื้อหาเมื่อผู้ใช้สลับไปหน้าต่างอื่น แต่การแตะใน PDF (iframe) ก็ทำให้หน้าหลัก
// ได้ blur เหมือนกัน เดิมแตะเอกสารเพื่อเลื่อนอ่านแล้วเอกสารจึงหายไปทั้งแผ่น
"use client";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MeetingFile } from "@/data";
import { DocumentLightbox } from "./DocumentPreview";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/services/fileStorage", () => ({ getFileObjectUrl: async () => "about:blank" }));

const file = { id: "F-1", name: "วาระ.pdf", description: "", storageKey: "k", mimeType: "application/pdf", uploadedBy: "ทดสอบ" } as unknown as MeetingFile;
const HIDDEN = "เนื้อหาถูกซ่อน";

let host: HTMLDivElement;
let root: Root;
const hasFocus = vi.spyOn(document, "hasFocus");

beforeEach(async () => {
  vi.useFakeTimers();
  hasFocus.mockReturnValue(true);
  URL.revokeObjectURL = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<DocumentLightbox file={file} onClose={() => {}} />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("DocumentLightbox", () => {
  it("สลับไปหน้าต่างอื่นแล้วซ่อนเนื้อหา กลับมาแล้วแสดงต่อ", () => {
    hasFocus.mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("blur")));
    expect(host.textContent).toContain(HIDDEN);
    hasFocus.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(host.textContent).not.toContain(HIDDEN);
  });

  it("แตะใน PDF แล้วเอกสารยังอยู่ แต่ถ้าสลับหน้าต่างต่อจากนั้นยังซ่อนให้", () => {
    act(() => {
      host.querySelector("iframe")!.focus();
      window.dispatchEvent(new Event("blur"));
    });
    expect(host.textContent).not.toContain(HIDDEN);

    // โฟกัสอยู่ใน iframe — เบราว์เซอร์ไม่ยิง blur ที่หน้าหลักอีกแล้วตอนสลับหน้าต่าง
    hasFocus.mockReturnValue(false);
    act(() => void vi.advanceTimersByTime(1000));
    expect(host.textContent).toContain(HIDDEN);
  });
});
