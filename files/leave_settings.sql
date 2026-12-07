-- ============================================================
-- 特休紀錄：leave_settings（到職日，離職試算用）
-- 版本: v1.0
-- 日期: 2026-12-07
-- 執行: 自架 Supabase Studio → SQL Editor 整份貼上（可重複執行）
-- 每人只能讀寫自己的資料
-- ============================================================

CREATE TABLE IF NOT EXISTS public.leave_settings (
  user_id   uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  hire_date date NOT NULL
);

ALTER TABLE public.leave_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leave_settings_own ON public.leave_settings;
CREATE POLICY leave_settings_own ON public.leave_settings FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

REVOKE ALL ON public.leave_settings FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_settings TO authenticated;

NOTIFY pgrst, 'reload schema';
