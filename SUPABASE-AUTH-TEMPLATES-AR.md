# قوالب Supabase Auth لمسار تسجيل لحظة

هذه القوالب مطابقة لتدفق `/signup.html`: المستخدم يدخل **كودًا رقميًا**؛ الصفحة لا تعالج روابط التأكيد داخل رسالة البريد.

## إعدادات مطلوبة

1. في **Authentication → Providers → Email** فعّل مزود البريد و**Confirm email**. إذا كان التأكيد مغلقًا فقد يُنشأ المستخدم مع جلسة مباشرة، والواجهة ترفض هذا الإعداد بدل إنشاء مطعم بلا إثبات بريد.
2. في **Authentication → Email Templates** استخدم `{{ .Token }}` في القوالب الثلاثة أدناه، ولا تعتمد على `{{ .ConfirmationURL }}` وحده.
3. اضبط مرسل البريد وSMTP، واختبر وصول الرسائل وانتهاء/استهلاك الكود على مشروع staging قبل ضبط `OWNER_ONBOARDING_ENABLED=true`.
4. استخدم `LAHZA_AUTH_PUBLIC_KEY` فقط (anon/publishable) في إعدادات التطبيق؛ لا تضع `service_role` في المتصفح أو في هذا الملف.

## 1) Confirm signup

**Subject**

```text
كود تأكيد حسابك في لحظة
```

**Body**

```html
<div dir="rtl" lang="ar" style="font-family:Arial,sans-serif;line-height:1.8;color:#142f48">
  <h2>تأكيد حساب لحظة</h2>
  <p>اكتب الكود التالي في صفحة التسجيل لتأكيد بريدك الإلكتروني:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px;direction:ltr;text-align:center">{{ .Token }}</p>
  <p>لو ما طلبتش إنشاء الحساب، تجاهل الرسالة.</p>
</div>
```

## 2) Magic link / OTP

يُستخدم هذا القالب لطلب `/auth/v1/otp`، مثل استكمال حساب موثّق لم ينشئ مطعمًا، وكذلك طلب كود استرجاع كلمة المدير عند تفعيل `OWNER_RECOVERY_ENABLED`.

**Subject**

```text
كود الدخول والتحقق من لحظة
```

**Body**

```html
<div dir="rtl" lang="ar" style="font-family:Arial,sans-serif;line-height:1.8;color:#142f48">
  <h2>كود التحقق من لحظة</h2>
  <p>اكتب الكود التالي في صفحة لحظة لإكمال العملية التي بدأتها:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px;direction:ltr;text-align:center">{{ .Token }}</p>
  <p>لو ما طلبتش الكود، تجاهل الرسالة.</p>
</div>
```

## 3) Reset password

يُستخدم هذا القالب لاستعادة كلمة مرور **حساب المالك** من زر «نسيت كلمة مرور الحساب؟».

**Subject**

```text
كود استعادة كلمة مرور حساب لحظة
```

**Body**

```html
<div dir="rtl" lang="ar" style="font-family:Arial,sans-serif;line-height:1.8;color:#142f48">
  <h2>استعادة كلمة مرور حسابك</h2>
  <p>اكتب الكود التالي في صفحة لحظة لاختيار كلمة مرور جديدة:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px;direction:ltr;text-align:center">{{ .Token }}</p>
  <p>لو ما طلبتش استعادة كلمة المرور، تجاهل الرسالة.</p>
</div>
```

## ملاحظات تشغيل

- استعادة كلمة مرور حساب المالك من Supabase Auth منفصلة عن استعادة كلمة مرور مدير المطعم؛ الأخيرة وحدها تتطلب `OWNER_RECOVERY_ENABLED=true`.
- `OWNER_ONBOARDING_ENABLED` و`OWNER_RECOVERY_ENABLED` يظلان `false` حتى نجاح اختبار البريد الفعلي ومسار قاعدة البيانات على staging.
- إذا لم تسمح خطة/إعدادات Supabase بتخصيص القوالب مع البريد المدمج، أعدّ SMTP مخصصًا أو Send Email hook قبل الإطلاق. راجع [توثيق قوالب Supabase Auth](https://supabase.com/docs/guides/auth/auth-email-templates).
