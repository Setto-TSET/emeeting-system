// TiDB Cloud ตัดการเชื่อมต่อที่ว่างเกิน 340 วินาทีโดยไม่แจ้ง client
// pool ต้องทิ้งการเชื่อมต่อที่ว่างก่อนถึงเวลานั้น ไม่งั้นคำขอแรก ๆ หลังระบบเงียบจะได้ ECONNRESET
const SERVER_IDLE_LIMIT_MS = 340_000;

test('pool closes idle connections before the server drops them', async () => {
  // ต้องปลอมเวลาก่อนโหลดโมดูล เพราะ pool ตั้งตัวจับเวลาตอนสร้าง
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const { default: pool, query, close } = await import('../../src/database/connection');
  try {
    let opened = 0;
    pool.on('connection', () => opened++);

    await Promise.all([query('SELECT 1'), query('SELECT 1')]);
    expect(opened).toBe(2);

    jest.advanceTimersByTime(SERVER_IDLE_LIMIT_MS);

    await query('SELECT 1');
    expect(opened).toBe(3);
  } finally {
    await close();
    jest.useRealTimers();
  }
});
