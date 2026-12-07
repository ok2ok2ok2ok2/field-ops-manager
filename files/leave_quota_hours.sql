-- ============================================================
-- 特休紀錄：每年總數改用小時（leave_quotas.total_hours）
-- 版本: v1.0
-- 日期: 2026-12-07
-- 公司按小時算特休，年初總數常含上一年遞延（例 69 小時），天數表示不了。
-- 舊的 days 換算成小時保留；之後 App 只寫 total_hours。可重複執行。
-- ============================================================

ALTER TABLE public.leave_quotas ADD COLUMN IF NOT EXISTS total_hours numeric(5,1) CHECK (total_hours >= 0);
ALTER TABLE public.leave_quotas ALTER COLUMN days DROP NOT NULL;
UPDATE public.leave_quotas SET total_hours = days * 8 WHERE total_hours IS NULL AND days IS NOT NULL;
NOTIFY pgrst, 'reload schema';
