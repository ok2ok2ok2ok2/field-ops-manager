-- ============================================================
-- 特休管理（全員）：leave_admin_people / leave_admin_accounts / leave_admin_entries / leave_admin_settings
-- 版本: v1.2（人員加 aliases 暱稱、resign_date 離職日；紀錄加 cal_event_id 防日曆重複匯入）
--       v1.1（加 leave_admin_settings：網頁上自訂勞基法特休規則）
-- 日期: 2026-12-11
-- 執行: 自架 Supabase Studio → SQL Editor 整份貼上（可重複執行）
-- 對應 NAS「☺特休\115 特休.xlsx」：人員 × 年度 × 假別（特休/補休/產檢假…）× 使用紀錄
-- 每個登入的人只能讀寫自己建的資料（管理者自己的一份，同事看不到）
-- ============================================================

CREATE TABLE IF NOT EXISTS public.leave_admin_people (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name      text NOT NULL CHECK (length(trim(name)) > 0),
  hire_date date,
  sort      int  NOT NULL DEFAULT 0,
  active    boolean NOT NULL DEFAULT true,
  UNIQUE (user_id, name)
);

-- 一個人一年一種假別一列；total = 年初時數（含遞延），unit = hour / day
CREATE TABLE IF NOT EXISTS public.leave_admin_accounts (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.leave_admin_people(id) ON DELETE CASCADE,
  year      int  NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  kind      text NOT NULL CHECK (length(trim(kind)) > 0),
  unit      text NOT NULL DEFAULT 'hour' CHECK (unit IN ('hour', 'day')),
  total     numeric(6,1) NOT NULL DEFAULT 0,
  note      text NOT NULL DEFAULT '',
  UNIQUE (person_id, year, kind)
);
CREATE INDEX IF NOT EXISTS leave_admin_accounts_user_year ON public.leave_admin_accounts (user_id, year);

-- date_from/date_to：單日兩個一樣；看不懂的日期文字放 date_text、日期留空
CREATE TABLE IF NOT EXISTS public.leave_admin_entries (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.leave_admin_accounts(id) ON DELETE CASCADE,
  amount     numeric(6,1) NOT NULL CHECK (amount > 0),
  date_from  date,
  date_to    date,
  date_text  text NOT NULL DEFAULT '',
  note       text NOT NULL DEFAULT '',
  seq        int  NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (date_to IS NULL OR date_from IS NULL OR date_to >= date_from)
);
CREATE INDEX IF NOT EXISTS leave_admin_entries_account ON public.leave_admin_entries (account_id);

-- 自訂勞基法規則（沒有這列＝用程式內建 LAW）；law = { version, checkedAt, table:[[年,天]], extraFrom, max }
CREATE TABLE IF NOT EXISTS public.leave_admin_settings (
  user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  law     jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.leave_admin_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_admin_settings_own ON public.leave_admin_settings;
CREATE POLICY leave_admin_settings_own ON public.leave_admin_settings FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

ALTER TABLE public.leave_admin_people   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_admin_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_admin_entries  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leave_admin_people_own ON public.leave_admin_people;
CREATE POLICY leave_admin_people_own ON public.leave_admin_people FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS leave_admin_accounts_own ON public.leave_admin_accounts;
CREATE POLICY leave_admin_accounts_own ON public.leave_admin_accounts FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS leave_admin_entries_own ON public.leave_admin_entries;
CREATE POLICY leave_admin_entries_own ON public.leave_admin_entries FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

REVOKE ALL ON public.leave_admin_people, public.leave_admin_accounts, public.leave_admin_entries, public.leave_admin_settings FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.leave_admin_people, public.leave_admin_accounts, public.leave_admin_entries, public.leave_admin_settings TO authenticated;

-- v1.2：日曆匯入用
ALTER TABLE public.leave_admin_people  ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}';   -- 日曆上的暱稱：小林、阿豪
ALTER TABLE public.leave_admin_people  ADD COLUMN IF NOT EXISTS resign_date date;                      -- 離職日
ALTER TABLE public.leave_admin_entries ADD COLUMN IF NOT EXISTS cal_event_id text;                     -- 從哪個日曆行程匯入
CREATE INDEX IF NOT EXISTS leave_admin_entries_cal ON public.leave_admin_entries (cal_event_id) WHERE cal_event_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
