# إعداد إشعارات فيشا بنا

تم تجهيز البنية البرمجية للتكامل مع OneSignal وSupabase. الإعدادات الخارجية التالية لازمة قبل تشغيل الإشعارات الفعلية.

## 1. إنشاء تطبيق OneSignal

1. أنشئ تطبيقًا في OneSignal واختر **Web / Push**.
2. اختر **Custom Code** في إعدادات Web.
3. أدخل الموقع الفعلي تحت **Settings > Push & in-app setup > Web**.
4. طابق App ID العام في `js/onesignal.js` مع App ID الظاهر في **Settings > Keys & IDs** في OneSignal.
5. استخدم خادمًا مستضافًا على HTTPS ولا تستخدم HTTP للعنوان الفعلي.

واجهة GitHub Pages المضبوطة هي مشروع فرعي. اضبط Site URL في OneSignal على origin الموقع (عادةً `https://karim123855.github.io`، دون `/etihad_fisha`). ارفع الملفين التاليين من جذر المستودع:

- `OneSignalSDKWorker.js` — `/etihad_fisha/OneSignalSDKWorker.js`
- `OneSignalSDKUpdaterWorker.js` — `/etihad_fisha/OneSignalSDKUpdaterWorker.js`

تهيئة `js/onesignal.js` تستخدم هذين المسارين والنطاق `/etihad_fisha/` مباشرة. اختر **Custom Code** في OneSignal ولا تستبدل إعداد المسارات البرمجية في `OneSignal.init()` بإعدادات Typical Site.

نطاق OneSignal يطابق نطاق PWA الحالي؛ لذلك `js/pwa.js` يسجل `OneSignalSDKWorker.js` كعامل مشترك، وهذا الملف يستورد SDK الخاص بـOneSignal و`service-worker.js` الخاص بالتخزين المؤقت الحالي. لا تسجل `service-worker.js` بشكل منفصل في النطاق نفسه.

لا تضع OneSignal REST API Key في ملفات الواجهة أو ملفات المستودع. المفتاح محفوظ بالفعل في Supabase Edge Function Secrets باسم `ONESIGNAL_REST_API_KEY`.

## 2. حسابات المشرفين

لا تعتمد الواجهة على البريد الإلكتروني وحده. بعد تسجيل الدخول إلى Supabase أضف معرف المستخدم إلى جدول `notification_admins`، أو أضف `role=admin` إلى `app_metadata` للمستخدم.

```sql
insert into public.notification_admins (user_id)
values ('USER_UUID');
```

يمكن فحص الصلاحية من استدعاء:

```sql
select public.is_notification_admin();
```

## 3. إعداد Supabase من لوحة التحكم (بدون CLI)

### SQL migration

1. افتح **Supabase Dashboard > SQL Editor > New query**.
2. انسخ النص الكامل من [migration SQL](./supabase/migrations/20261229000000_notification_system.sql) والصقه ثم اضغط **Run**.

### Edge Function للإرسال اليدوي

1. افتح **Edge Functions > Deploy a new function > Via Editor**.
2. اسم الدالة بالضبط: `send-notification`.
3. استبدل محتوى `index.ts` بنص [Edge Function code](./supabase/functions/send-notification/index.ts) كاملًا، ثم انشرها.
4. تأكد أن **Verify JWT** مفعّل. الدالة تتحقق كذلك من JWT وصلاحية المستخدم كمسؤول.

هذه الدالة تستخدم الأسرار الموجودة في Supabase: `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY`, `SUPABASE_URL`, و`SUPABASE_SERVICE_ROLE_KEY`. لا يلزم إدخال REST API Key في الموقع أو GitHub.

### الدوال الآلية

لوحة Supabase هي محرر ملفات منفرد. الدالتان `process-notification-event` و`process-notification-outbox` في المستودع تستخدمان ملفات مشتركة من `_shared`، لذلك انشرهما من مستودع Edge Functions أو انسخ واعمل تضمينًا لكود `_shared` داخل كل دالة قبل نشرهما عبر المحرر. لا تنشرهما حتى تراجع إعدادات Webhook وCron، فهما ليسا مطلوبين لتجربة الإرسال اليدوي.

## 4. معالج القوائم التلقائية

جدول `notification_outbox` يعالج Jobs مرارًا حتى خمس محاولات. أنشئ مجدولًا عبر Supabase Cron أو مزود جدولة خارجي يستدعي:

- الدالة: `process-notification-outbox`
- التكرار: كل دقيقة
- الهيدر: `x-notification-secret: <NOTIFICATION_WEBHOOK_SECRET>`

الـdatabase triggers المضافة تلقائيًا تتعامل مع:

- `site_announcements`: إعلان جديد أو تفعيل إعلان
- `workers`: خدمة/عامل مهني جديد
- `pharmacies`: صيدلية جديدة
- `ambulance_status`: تحديث حالة الإسعاف

لا ترسل الإشعارات التلقائية إلا وفق قاعدة الحدث وإعداد الفئة وإعداد الإرسال التلقائي.

## 5. اختبار اشتراك الزائر

1. افتح الموقع عبر HTTPS.
2. افتح مركز الإشعارات من الجرس أو من قسم الصلاة.
3. اضغط تفعيل الإشعارات؛ لا يُطلب الإذن تلقائيًا عند تحميل الصفحة.
4. اختر الفئات المطلوبة ثم تحقق من ظهور الاشتراك في لوحة OneSignal.
5. اضغط تعقيب الإشعارات لتعطيل الاشتراك من الجهاز عند الرغبة.

إذا كان المتصفح يرفض الإذن، فعّل الإشعارات يدويًا من إعدادات المتصفح للموقع.

## 6. إرسال إشعار إداري

افتح لوحة الإدارة > إدارة الإشعارات. الإرسال يحتاج JWT صالحًا ومستخدمًا مدرجًا في `notification_admins` أو صاحب role في app_metadata. يتم التحقق من الصلاحية داخل Edge Function، وليس اعتمادًا على البريد في الواجهة فقط.

الإرسال المباشر يقبل حملات لكل فئة أو لجمهور الفئة، ويقبل رابط وجهة آمنًا.

## 7. فئات الإشعارات

الفئات المدعومة حاليًا:

- `village_news`
- `announcements`
- `services`
- `emergency`
- `community`

لكل فئة يتم حفظ tag بقيمة `true` أو `false` عبر OneSignal SDK. الإرسال النهائي يستخدم فلاتر الـtag والفئة يجب أن تكون مفعلة عالميًا ويجب السماح بالإرسال اليدوي أو التلقائي حسب نوع الحملة.

لإضافة فئة جديدة:

1. أضف الفئة إلى `notification_settings`.
2. أضفها إلى مصفوفة الفئات في `js/onesignal.js`.
3. أضفها إلى واجهة الإدارة وقوائم الجمهور.
4. استخدم الفئة الجديدة في قاعدة الحدث أو الحملات.
5. لا تضف مستكشفات حقل أو أسرارًا إلى الواجهة.

## 8. التحقق وأمان الخدمة

- لا يحتوي Git على REST API key أو service-role key.
- جداول الإشعارات محمية بـRLS؛ الزوار المجهولون لا يستطيعون قراءتها أو تغييرها.
- حملة الإرسال وسجل الأخطاء متاحان للمشرفين فقط.
- الإرسال لا يثبت أن جهازًا واحدًا استلمه؛ الحقل `onesignal_notification_id` يثبت قبول مزود الخدمة فقط.
- بطاقات الطوارئ لا تتجاوز إذن المتصفح ولا تنشئ اشتراكًا قسريًا.

## 9. تدوير الأسرار

عند تغيير REST API key:

1. أنشئ/دوّر المفتاح في OneSignal.
2. حدّث قيمة `ONESIGNAL_REST_API_KEY` من **Project Settings > Edge Functions > Secrets**.
3. أعد نشر Edge Function إذا كان ذلك مطلوبًا.
4. ألغِ المفتاح القديم بعد التحقق.

عند تغيير service-role key، حدّث سر Supabase من اللوحة أو CLI ولا تنزله في ملفات المستودع.
