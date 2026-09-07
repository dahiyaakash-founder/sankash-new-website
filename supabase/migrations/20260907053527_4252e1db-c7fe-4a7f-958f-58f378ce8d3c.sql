UPDATE public.leads
SET assigned_to = '1362c9d5-692d-4bf7-a40c-cb5701a27982',
    updated_at = now()
WHERE assigned_to IN (
  '057a7374-d9a3-4936-a53d-4e15ae12f5a4', -- Nayansi Sharma
  '301e2938-8952-4cf1-ba33-4c26d2f88bc6'  -- Shibani Dhiman
);