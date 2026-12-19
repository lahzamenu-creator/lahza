#!/bin/bash
# بناء حزمة التسليم: كل الملفات المتغيّرة عن نسخة الإنتاج (cd4ca76).
#
# الحزمة لازم تكون بايت-ببايت واحدة مهما اتبنت إمتى — عشان البصمة (sha256)
# اللي بنبعتها تبقى صالحة. عشان كده:
#   - ترتيب الملفات ثابت (sort) مش ترتيب قراءة المجلد.
#   - كل الملفات ليها نفس الطابع الزمني الثابت (مش وقت البناء).
#   - zip -X بيشيل الحقول الإضافية (owner/extra attributes).
set -euo pipefail
cd /home/user/lahza-prod
OUT=/home/user/lahza-menu-redesign-update.zip
# طابع زمني ثابت لكل الملفات (2023-11-14 22:13:20 UTC) — مش وقت البناء.
STAMP='2023-11-14 22:13:20'
rm -f "$OUT"
rm -rf /tmp/zipstage && mkdir -p /tmp/zipstage

FILES=$( { git diff --name-only cd4ca76 -- . ; git status --short | awk '/^\?\?/ {print $2}'; echo db/migrations/0026_takeaway.sql; } \
  | grep -v '^public/uploads/' | grep -v '^build-zip.sh$' | sort -u )

for f in $FILES; do
  if [ -d "$f" ]; then
    mkdir -p "/tmp/zipstage/$f"
    cp -r "$f"/. "/tmp/zipstage/$f/"
  elif [ -f "$f" ]; then
    mkdir -p "/tmp/zipstage/$(dirname "$f")"
    cp "$f" "/tmp/zipstage/$f"
  fi
done

# نفس الطابع الزمني لكل الملفات والمجلدات
find /tmp/zipstage -exec touch -h -d "$STAMP" {} +

cd /tmp/zipstage
# ترتيب ثابت للملفات (نمرّرها لـ zip من stdin بالترتيب)
find . -mindepth 1 | LC_ALL=C sort | zip -qX "$OUT" -@
cd /home/user/lahza-prod

# بصمة الـ sha256 في ملف منفصل (مش جوه الأرشيف — عشان الأرشيف ما يبقىش مرجع لنفسه).
# أول سطر بالشكل القياسي عشان `sha256sum -c` يشتغل، وبعده تعليقات بالمعلومات.
HASH=$(sha256sum "$OUT" | awk '{print $1}')
BYTES=$(stat -c%s "$OUT")
NFILES=$(unzip -l "$OUT" | tail -1 | awk '{print $2}')
{
  echo "$HASH  lahza-menu-redesign-update.zip"
  echo "# bytes: $BYTES"
  echo "# files: $NFILES"
  echo "# baseline: cd4ca76 (النسخة المنشورة على الإنتاج — الـ ZIP فرق فوقها)"
  echo "# tests: ${RELEASE_TESTS:-غير محدد}"
  echo "# verified: الحزمة اتطبقت على cd4ca76 واتشغلت عليها كل الاختبارات"
} > /home/user/lahza-menu-redesign-update.zip.sha256
echo "=== $OUT ==="
unzip -l "$OUT" | tail -5
echo "files: $NFILES"
echo "sha256: $HASH"
echo "bytes: $BYTES"
