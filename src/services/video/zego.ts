// ═══════════════════════════════════════════
// ZegoCloud Engine — เชื่อม SDK จริง (zego-express-engine-webrtc)
//
// หลักการ: engine ไม่ยุ่งกับ DOM เลย — มันเก็บ MediaStream แล้วส่งรายการช่อง
// (VideoTile) ออกทาง onTiles ให้ React เป็นคนวาด
// เดิม engine append <video> ใส่ container เอง ทำให้ทุกช่องซ้อนทับกัน
// และ React ไม่รู้ว่ามีใครอยู่ในห้องบ้าง
//
// เสียง: จับไมค์ตั้งแต่ mount เสมอ แล้วใช้ mutePublishStreamAudio ปิด/เปิด
// (เร็วกว่าและไม่ต้องขอสิทธิ์ใหม่ทุกครั้งเหมือนการปิดอุปกรณ์จริง)
// ═══════════════════════════════════════════

import { requestVideoCredential } from "@/services/credentials";
import type {
  EmbeddedEngine,
  EmbeddedSession,
  JoinContext,
  VideoTile,
} from "./types";

const noopSession: EmbeddedSession = {
  dispose() {},
  onLeft() {},
};

/** ขึ้นต้น streamID ของจอที่แชร์ — ฝั่งรับใช้แยกจอออกจากกล้อง (กล้องขึ้นต้นด้วย stream_) */
const SCREEN_STREAM_PREFIX = "screen_";

/**
 * ผู้ใช้กดยกเลิกหน้าต่างเลือกจอเอง ไม่ใช่ความผิดพลาด
 * SDK ให้ code 1103042 เฉพาะ Chrome/Edge ส่วน Firefox/Safari ได้ NotAllowedError ห่อมาใน msg
 * ("denied by system" คือระบบปฏิบัติการไม่ให้จับจอ อันนั้นต้องบอกผู้ใช้)
 */
function isPickerCancelled(error: unknown): boolean {
  const { code, msg = "" } = error as { code?: number; msg?: string };
  return code === 1103042 || (msg.includes("NotAllowedError") && !msg.includes("by system"));
}

/** แปลง error ของ SDK/เบราว์เซอร์ เป็นข้อความที่ผู้ใช้อ่านรู้เรื่อง */
function describeMediaError(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "msg" in error
      ? String((error as { msg: unknown }).msg)
      : String(error);

  // SDK ห่อ error ของเบราว์เซอร์เป็น { code, msg: "NotAllowedError: ..." } ไม่มี name ให้เช็ค — ต้องดูจาก msg ด้วย
  if (name === "NotAllowedError" || /NotAllowed|permission|denied/i.test(msg)) {
    return "เบราว์เซอร์ไม่อนุญาตให้ใช้ไมค์/กล้อง — กดไอคอนกุญแจข้าง URL แล้วอนุญาต จากนั้นรีเฟรชหน้า";
  }
  if (name === "NotFoundError" || /not\s*found|no device/i.test(msg)) {
    return "ไม่พบไมค์หรือกล้องในเครื่องนี้";
  }
  if (name === "NotReadableError" || /NotReadable|in use|busy/i.test(msg)) {
    return "ไมค์/กล้องถูกโปรแกรมอื่นใช้อยู่ — ปิดโปรแกรมนั้นแล้วลองใหม่";
  }
  return msg || "เชื่อมต่อห้องประชุมไม่สำเร็จ";
}

export const zegoEngine: EmbeddedEngine = {
  id: "zegocloud",
  requiresBackend: true,

  async mount(_container: HTMLElement, ctx: JoinContext): Promise<EmbeddedSession> {
    void _container; // engine ไม่แตะ DOM — React เป็นคนวาดจาก onTiles

    if (!ctx.credential) {
      console.warn("[zegoEngine] ไม่มี credential — คืน session เปล่า");
      return noopSession;
    }

    const { token, appId, serverUrl, providerRoomId } = ctx.credential;

    // callback ที่หน้าจอลงทะเบียนไว้ — เก็บเป็นตัวแปรเพราะอาจถูกตั้งหลัง mount เสร็จ
    let onTilesCb: ((tiles: VideoTile[]) => void) | null = null;
    let onLevelsCb: ((levels: Record<string, number>) => void) | null = null;
    let onErrorCb: ((message: string) => void) | null = null;
    let onLeftCb: (() => void) | null = null;

    const tiles = new Map<string, VideoTile>();
    const emitTiles = () => onTilesCb?.([...tiles.values()]);
    // error ระหว่าง mount เกิดก่อนหน้าจอจะเรียก onError ได้ — เก็บไว้ส่งตอนลงทะเบียน ไม่งั้นหายเงียบ
    let pendingError: string | null = null;
    const emitError = (message: string) => {
      console.warn("[zegoEngine]", message);
      if (onErrorCb) onErrorCb(message);
      else pendingError = message;
    };

    try {
      // SDK เป็น client-only — import แบบ dynamic เพื่อไม่ให้ bundle ตอน SSR
      const { ZegoExpressEngine } = await import("zego-express-engine-webrtc");

      const zg = new ZegoExpressEngine(appId, serverUrl);
      const userID = ctx.userId ?? ctx.displayName;
      const streamID = `stream_${providerRoomId}_${userID}_${Date.now()}`;

      const support = await zg.checkSystemRequirements("webRTC");
      if (support.webRTC === false) {
        zg.destroyEngine();
        return {
          ...noopSession,
          onError(cb) {
            cb("เบราว์เซอร์นี้ไม่รองรับ WebRTC — ใช้ Chrome หรือ Edge เวอร์ชันล่าสุด");
          },
        };
      }

      // ── คนอื่นในห้อง ──
      // ต้องลงทะเบียนก่อน loginRoom: SDK แจ้งสตรีมที่มีอยู่แล้วครั้งเดียวตอน login สำเร็จ
      // ถ้ารอหลังขอสิทธิ์กล้อง คนที่เข้าทีหลังจะไม่เห็นใครที่อยู่ก่อน รวมถึงจอที่กำลังแชร์
      zg.on("roomStreamUpdate", async (_roomID, updateType, streamList) => {
        if (updateType === "ADD") {
          for (const s of streamList) {
            if (tiles.has(s.streamID)) continue;
            try {
              const remoteStream = await zg.startPlayingStream(s.streamID);
              tiles.set(s.streamID, {
                id: s.streamID,
                userId: s.user.userID,
                userName: s.user.userName || s.user.userID,
                stream: remoteStream,
                isLocal: false,
                isScreen: s.streamID.startsWith(SCREEN_STREAM_PREFIX),
                micOn: true,
                cameraOn: true,
              });
              emitTiles();
            } catch (playError) {
              emitError(`ดึงภาพของ ${s.user.userName || s.user.userID} ไม่สำเร็จ`);
              console.warn("[zegoEngine] startPlayingStream ล้มเหลว:", playError);
            }
          }
        } else if (updateType === "DELETE") {
          for (const s of streamList) {
            zg.stopPlayingStream(s.streamID);
            tiles.delete(s.streamID);
          }
          emitTiles();
        }
      });

      // สถานะไมค์/กล้องของคนอื่น — ของจริง ไม่ใช่ค่าสุ่มเหมือนห้องจำลอง
      zg.on("remoteMicStatusUpdate", (remoteStreamID, status) => {
        const tile = tiles.get(remoteStreamID);
        if (!tile) return;
        tiles.set(remoteStreamID, { ...tile, micOn: status === "OPEN" });
        emitTiles();
      });
      zg.on("remoteCameraStatusUpdate", (remoteStreamID, status) => {
        const tile = tiles.get(remoteStreamID);
        if (!tile) return;
        tiles.set(remoteStreamID, { ...tile, cameraOn: status === "OPEN" });
        emitTiles();
      });

      await zg.loginRoom(
        providerRoomId,
        token,
        { userID, userName: ctx.displayName },
        { userUpdate: true }
      );

      // ── จับไมค์ + กล้อง ──
      // ลองทีละระดับ: กล้อง+ไมค์ → ไมค์อย่างเดียว → ไม่มีเลย (join ห้องแบบดู/ฟังคนอื่นอย่างเดียว)
      // ห้ามให้ทั้งห้อง mount ล้มเหลวแค่เพราะสิทธิ์กล้อง/ไมค์ถูกปฏิเสธหรือเครื่องไม่มีอุปกรณ์เลย
      let localStream: MediaStream | null = null;
      let hasCamera = true;
      let viewOnlyReason = "";
      try {
        localStream = await zg.createStream({ camera: { video: true, audio: true } });
      } catch (cameraError) {
        console.warn("[zegoEngine] เปิดกล้องไม่ได้ ใช้เสียงอย่างเดียว:", cameraError);
        hasCamera = false;
        try {
          localStream = await zg.createStream({ camera: { video: false, audio: true } });
        } catch (micError) {
          console.warn("[zegoEngine] ไมค์ก็ใช้ไม่ได้ — join ห้องแบบดู/ฟังอย่างเดียว:", micError);
          viewOnlyReason = `ไม่สามารถใช้กล้อง/ไมค์ได้ (${describeMediaError(micError)}) — เข้าประชุมแบบดู/ฟังอย่างเดียว`;
          emitError(viewOnlyReason);
        }
      }

      if (localStream) {
        // สถานะเริ่มต้น: ไมค์เปิด กล้องปิด — ใช้ mute ไม่ใช่ปิดอุปกรณ์ เพื่อสลับได้ทันที
        zg.mutePublishStreamAudio(localStream, false);
        if (hasCamera) zg.mutePublishStreamVideo(localStream, true);

        await zg.startPublishingStream(streamID, localStream);

        tiles.set(streamID, {
          id: streamID,
          userId: userID,
          userName: ctx.displayName,
          stream: localStream,
          isLocal: true,
          isScreen: false,
          micOn: true,
          cameraOn: false,
        });
        emitTiles();
      }

      // ── ระดับเสียง → ไฮไลต์คนที่กำลังพูด ──
      // เก็บสะสมไว้ก้อนเดียว — soundLevelUpdate (คนอื่น) กับ capturedSoundLevelUpdate (เราเอง)
      // มาคนละ event ถ้าส่งแยกกันหน้าจอจะเห็นทีละฝั่งแล้วกระพริบ
      const soundLevels: Record<string, number> = {};
      zg.setSoundLevelDelegate(true, 500);
      zg.on("soundLevelUpdate", (soundLevelList) => {
        for (const info of soundLevelList) {
          soundLevels[info.streamID] = info.soundLevel;
        }
        onLevelsCb?.({ ...soundLevels });
      });
      zg.on("capturedSoundLevelUpdate", (soundLevel) => {
        soundLevels[streamID] = soundLevel;
        onLevelsCb?.({ ...soundLevels });
      });

      // token มีอายุ 30 นาที — SDK เตือน 30 วินาทีก่อนหมด ต้องขอใหม่แล้วต่ออายุ
      // ไม่งั้นประชุมที่ยาวเกินครึ่งชั่วโมงทุกคนจะหลุดพร้อมกัน แล้วเห็นข้อความ KICKOUT ที่ไม่ตรงกับสาเหตุ
      zg.on("tokenWillExpire", async (roomID) => {
        const result = await requestVideoCredential("zegocloud", ctx.meetingId);
        if (result.ok) {
          zg.renewToken(result.credential.token, roomID);
        } else {
          emitError(`ต่ออายุการเชื่อมต่อห้องประชุมไม่สำเร็จ (${result.reason}) — วิดีโออาจหลุดในไม่ช้า ลองรีเฟรชหน้า`);
        }
      });

      zg.on("roomStateChanged", (_roomID, reason, errorCode) => {
        if (reason === "KICKOUT") {
          emitError("ถูกนำออกจากห้องประชุม — บัญชีนี้เข้าห้องเดียวกันจากอีกแท็บ/อีกเครื่อง");
          onLeftCb?.();
        } else if (reason === "LOGIN_FAILED") {
          emitError(`เข้าห้องประชุมไม่สำเร็จ (code ${errorCode}) — สิทธิ์เข้าห้องหมดอายุหรือไม่ตรงกับผู้ใช้ ลองรีเฟรชหน้า`);
        } else if (reason === "RECONNECT_FAILED") {
          emitError("การเชื่อมต่อหลุดและต่อกลับไม่ได้");
          onLeftCb?.();
        }
      });

      // ── แชร์หน้าจอ: สตรีมที่สอง ไม่แตะสตรีมกล้อง/ไมค์ ──
      let screen: { id: string; stream: MediaStream } | null = null;
      // เป็น true ตั้งแต่เปิดหน้าต่างเลือกจอ — กันเปิดซ้อน และให้การหยุดระหว่างเลือกจอมีผล
      let screenWanted = false;

      const stopScreen = () => {
        screenWanted = false;
        if (!screen) return;
        const { id, stream } = screen;
        screen = null;
        zg.stopPublishingStream(id);
        zg.destroyStream(stream);
        tiles.delete(id);
        emitTiles();
      };

      const startScreen = async () => {
        if (screenWanted) return;
        screenWanted = true;
        try {
          const stream = await zg.createStream({ screen: true });
          if (!screenWanted) {
            // ออกจากห้องหรือเริ่มแชร์เอกสารไประหว่างเลือกจอ — หยุด track เองก่อน เพราะ engine อาจถูกทำลายไปแล้ว
            stream.getTracks().forEach((track) => track.stop());
            zg.destroyStream(stream);
            return;
          }
          const id = `${SCREEN_STREAM_PREFIX}${providerRoomId}_${userID}_${Date.now()}`;
          screen = { id, stream };
          if (!zg.startPublishingStream(id, stream)) throw new Error("startPublishingStream คืน false");
          tiles.set(id, {
            id,
            userId: userID,
            userName: ctx.displayName,
            stream,
            isLocal: true,
            isScreen: true,
            micOn: false,
            cameraOn: true,
          });
          emitTiles();
        } catch (error) {
          stopScreen();
          if (isPickerCancelled(error)) return;
          console.warn("[zegoEngine] แชร์หน้าจอล้มเหลว:", error);
          emitError("แชร์หน้าจอไม่สำเร็จ — ตรวจว่าระบบอนุญาตให้เบราว์เซอร์บันทึกหน้าจอ แล้วลองใหม่");
        }
      };

      // ผู้ใช้กด "หยุดแชร์" จากแถบของเบราว์เซอร์ หรือปิดหน้าต่างที่แชร์อยู่
      zg.on("screenSharingEnded", stopScreen);

      zg.on("publisherStateUpdate", (state) => {
        if (state.state === "NO_PUBLISH" && state.errorCode !== 0) {
          if (state.streamID === screen?.id) stopScreen();
          emitError(`ส่งสัญญาณไม่สำเร็จ (code ${state.errorCode})`);
        }
      });

      let disposed = false;

      return {
        dispose() {
          if (disposed) return;
          disposed = true;
          try {
            stopScreen();
            for (const tile of tiles.values()) {
              if (!tile.isLocal) zg.stopPlayingStream(tile.id);
            }
            if (localStream) {
              zg.stopPublishingStream(streamID);
              zg.destroyStream(localStream);
            }
            zg.logoutRoom(providerRoomId);
            zg.destroyEngine();
          } catch (err) {
            console.warn("[zegoEngine] dispose error:", err);
          }
          tiles.clear();
        },
        onLeft(cb) {
          onLeftCb = cb;
        },
        onTiles(cb) {
          onTilesCb = cb;
          cb([...tiles.values()]);
        },
        onSoundLevels(cb) {
          onLevelsCb = cb;
        },
        onError(cb) {
          onErrorCb = cb;
          if (pendingError) cb(pendingError);
          pendingError = null;
        },
        setMicEnabled(on) {
          if (!localStream) {
            emitError(viewOnlyReason);
            return false;
          }
          // mutePublishStreamAudio ของ SDK คืน void ไม่ใช่ boolean — เช็ค !ok แบบเดิมจะเป็น false
          // เสมอ (ปุ่มปิดไมค์กดไม่ติด) ต้องจับด้วย try/catch แทนเพื่อรู้ว่าสำเร็จจริงไหม
          try {
            zg.mutePublishStreamAudio(localStream, !on);
          } catch (error) {
            emitError(describeMediaError(error));
            return false;
          }
          const local = tiles.get(streamID);
          if (local) {
            tiles.set(streamID, { ...local, micOn: on });
            emitTiles();
          }
          return true;
        },
        setCameraEnabled(on) {
          if (!localStream || !hasCamera) {
            emitError(viewOnlyReason || "เครื่องนี้ไม่มีกล้องที่ใช้ได้ — เข้าประชุมด้วยเสียงอย่างเดียว");
            return false;
          }
          try {
            zg.mutePublishStreamVideo(localStream, !on);
          } catch (error) {
            emitError(describeMediaError(error));
            return false;
          }
          const local = tiles.get(streamID);
          if (local) {
            tiles.set(streamID, { ...local, cameraOn: on });
            emitTiles();
          }
          return true;
        },
        setScreenShareEnabled(on) {
          if (on) void startScreen();
          else stopScreen();
        },
      };
    } catch (error) {
      const message = describeMediaError(error);
      // error ของ ZegoCloud SDK มักเป็น plain object { code, msg } ไม่ใช่ Error instance —
      // log ตัว error ดิบจะโชว์ {} ใน Next.js dev overlay เพราะ serialize ไม่ออก
      // log message ที่แปลแล้วแทน จะได้เห็นสาเหตุจริง
      console.error("[zegoEngine] mount ล้มเหลว:", message, error);
      return {
        ...noopSession,
        onError(cb) {
          cb(message);
        },
      };
    }
  },
};
