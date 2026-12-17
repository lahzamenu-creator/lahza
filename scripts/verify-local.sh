#!/usr/bin/env bash
# ============================================================
#  لحظة | التحقق المحلي الكامل (migrations + كل الاختبارات + تشغيل)
#
#  المتطلبات: Postgres 17 محلي شغّال على بورت 55439
#    (سطر "init" بيبّيه لو مش موجود — عدّله على جهازك لو Postgres في مكان تاني)
#
#  ⚠️ الاختبارات بتتحطم عادي — متوجههاش لداتابيز حقيقية.
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

DB=lahza_disposable_test
PORT=55439
export PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=local_owner

echo "▸ 1) قاعدة البيانات والأدوار"
if ! psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
  createdb "$DB"
fi
psql -d "$DB" -c "
  DO \$\$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='local_app')        THEN CREATE ROLE local_app LOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='local_platform')   THEN CREATE ROLE local_platform LOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='local_onboarding') THEN CREATE ROLE local_onboarding LOGIN; END IF;
  END \$\$;" >/dev/null
echo "  ✔ جاهزة"

echo "▸ 2) الحزم"
npm install --silent

export LAHZA_ENV=local
export ADMIN_DATABASE_URL="postgresql://local_owner@127.0.0.1:$PORT/$DB"
export APP_DATABASE_URL="postgresql://local_app@127.0.0.1:$PORT/$DB"
export PLATFORM_DATABASE_URL="postgresql://local_platform@127.0.0.1:$PORT/$DB"
export OWNER_DATABASE_URL="postgresql://local_onboarding@127.0.0.1:$PORT/$DB"
export SESSION_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
# ملاحظة: متحطّش PUBLIC_RATE_LIMIT_MODE هنا — لو اتحط، الحماية تشتغل محليًا
# والاختبارات (اللي مبتبعتهاش x-forwarded-for) هترجع 503. اختبارات الحدود بتحطّها بنفسها.
export PUBLIC_RATE_LIMIT_HMAC_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
unset PUBLIC_RATE_LIMIT_MODE || true

echo "▸ 3) migrations (المتوقع $(ls db/migrations/*.sql | wc -l | tr -d ' '))"
npm run migrate

echo "▸ 4) صلاحيات الأدوار (لازم بعد أي migration جديدة فيها أدوار)"
psql -d "$DB" -c "
  GRANT lahza_app TO local_app;
  GRANT lahza_platform TO local_platform;
  GRANT lahza_onboarding TO local_onboarding;" >/dev/null
echo "  ✔ اتعملت"

echo "▸ 5) الاختبارات"
npm test

echo "▸ 6) اختبارات التسجيل (المتخطّاة افتراضيًا)"
LAHZA_OWNER_LOCAL_TEST=1 node --test --test-concurrency=1 tests/owner-db-integration.test.mjs

echo "▸ 7) بيانات تجريبية (اختياري — بتطبع اللوجن والـ PINs)"
echo "   npm run seed"

echo "▸ 8) تشغيل السيرفر"
echo "   npm run dev   →  http://localhost:3000/t/<token> | /s/<slug> | /m/<slug> | /admin"
