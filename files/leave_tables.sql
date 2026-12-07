-- ============================================================
-- 特休紀錄：leave_quotas（每年天數）+ leave_records（每次請假）
-- 版本: v1.0
-- 日期: 2026-12-04
-- 執行: 自架 Supabase Studio → SQL Editor 整份貼上（可重複執行）
-- 每人只能讀寫自己的資料
-- ============================================================

CREATE TABLE IF NOT EXISTS public.leave_quotas (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  year    int  NOT NULL,
  days    numeric(4,1) NOT NULL CHECK (days >= 0),
  PRIMARY KEY (user_id, year)
);

CREATE TABLE IF NOT EXISTS public.leave_records (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  leave_date date NOT NULL,
  start_time time NOT NULL,
  end_time   time NOT NULL,
  hours      numeric(3,1) NOT NULL CHECK (hours BETWEEN 0.5 AND 8 AND mod(hours, 0.5) = 0),
  note       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS leave_records_user_date ON public.leave_records (user_id, leave_date);

ALTER TABLE public.leave_quotas  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leave_quotas_own ON public.leave_quotas;
CREATE POLICY leave_quotas_own ON public.leave_quotas FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS leave_records_own ON public.leave_records;
CREATE POLICY leave_records_own ON public.leave_records FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

REVOKE ALL ON public.leave_quotas, public.leave_records FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_quotas, public.leave_records TO authenticated;

NOTIFY pgrst, 'reload schema';
