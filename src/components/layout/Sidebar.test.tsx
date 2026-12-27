// src/components/layout/Sidebar.test.tsx
//
// เมนูมือถืออยู่ใน layout ที่ไม่ถูก unmount ตอนเปลี่ยนหน้า — ถ้าไม่สั่งปิดเอง
// กดเมนูแล้วหน้าใหม่จะโหลดอยู่ข้างหลัง โดยเมนูยังบังทั้งจอ
"use client";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import Sidebar from "./Sidebar";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, onClick, ...rest }: React.ComponentProps<"a">) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/context/UserContext", () => ({
  useCurrentUser: () => ({
    currentUser: { id: "U-1", name: "ผู้ใช้ทดสอบ", email: "u1@test.local", department: "", systemRole: "secretary" },
    signOut: vi.fn(),
  }),
}));

describe("Sidebar — เมนูมือถือ", () => {
  let container: HTMLDivElement;
  let root: Root;

  const menu = () => document.querySelector<HTMLElement>('[role="dialog"]');

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Sidebar />));
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="เปิดเมนู"]')!.click());
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("กดลิงก์แล้วเมนูปิด", () => {
    expect(menu()).not.toBeNull();
    act(() => menu()!.querySelector<HTMLAnchorElement>('a[href="/documents"]')!.click());
    expect(menu()).toBeNull();
  });

  it("กดลิงก์ของหน้าที่เปิดอยู่ก็ปิดเหมือนกัน", () => {
    act(() => menu()!.querySelector<HTMLAnchorElement>('nav a[href="/dashboard"]')!.click());
    expect(menu()).toBeNull();
  });
});
