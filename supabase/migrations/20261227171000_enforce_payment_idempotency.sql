-- Prevent duplicate purchases for the same user/design and prevent replaying
-- one Razorpay payment into multiple purchases or subscriptions.
create unique index if not exists purchases_user_design_unique
    on public.purchases (user_id, design_id);

create unique index if not exists purchases_payment_id_unique
    on public.purchases (payment_id)
    where nullif(trim(payment_id), '') is not null;

create unique index if not exists user_subscriptions_payment_id_unique
    on public.user_subscriptions (payment_id)
    where nullif(trim(payment_id), '') is not null;
