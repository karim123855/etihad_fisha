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
2. انسخ النص الكامل من [migration الإشعارات](./supabase/migrations/20261229000000_notification_system.sql) والصقه ثم اضغط **Run**.
3. أنشئ استعلامًا جديدًا، ثم انسخ وشغّل [migration النشر والتحكم بالإشعارات لكل إجراء](./supabase/migrations/20261229170000_admin_publish_controls.sql).
4. أنشئ استعلامًا جديدًا، ثم انسخ وشغّل [migration إشعارات الصلاة والأذكار](./supabase/migrations/20261230100000_prayer_push_notifications.sql).

تضيف migration الثانية عمود `is_published` للجداول التي يديرها المشرف، مع إبقاء السجلات الحالية منشورة. تُطبّق سياسات القراءة والإدارة على الأجرة والإعلان والإسعاف والصيدليات والعاملين. جدول المتبرعين يحتفظ بسياسات RLS الحالية حتى لا تتعطل إضافة وتعديل السجلات العامة؛ الموقع نفسه يعرض المنشور فقط. في نماذج الإدارة اختر **نشر على الموقع**، واختر **إرسال إشعار للمشتركين** فقط عند الحاجة. إرسال الإشعار من هذه النماذج يستخدم الدالة `send-notification` مباشرة ولا يحتاج إلى Cron. حذف سجل يعرض سؤالًا منفصلًا لإرسال إشعار اختياري.

تُعطّل migration الثانية قواعد الإرسال التلقائي الخاصة بالإعلانات والخدمات والتحديثات المهمة حتى لا تتكرر الإشعارات بجانب الاختيار اليدوي لكل إجراء.

### Edge Function للإرسال اليدوي

1. افتح **Edge Functions > Deploy a new function > Via Editor**.
2. اسم الدالة بالضبط: `send-notification`.
3. استبدل محتوى `index.ts` بنص [Edge Function code](./supabase/functions/send-notification/index.ts) كاملًا، ثم انشرها.
4. تأكد أن **Verify JWT** مفعّل. الدالة تتحقق كذلك من JWT وصلاحية المستخدم كمسؤول.

هذه الدالة تستخدم `SUPABASE_URL` الذي يوفره Supabase تلقائيًا، والأسرار `ONESIGNAL_APP_ID` و`ONESIGNAL_REST_API_KEY` و`FISHA_SERVICE_ROLE_KEY` من **Edge Functions > Secrets**. قيمة `FISHA_SERVICE_ROLE_KEY` هي Secret key الخاص بمشروع Supabase. لا تستخدم اسمًا مخصصًا يبدأ بـ`SUPABASE_`، ولا تضع أي مفتاح سري في الموقع أو GitHub.

إذا أعادت الدالة `ADMIN_LOOKUP_FAILED`، شغّل [migration صلاحيات الدالة](./supabase/migrations/20261229182000_notification_service_role_grants.sql) من **Supabase Dashboard > SQL Editor**.

### الدوال الآلية

لوحة Supabase هي محرر ملفات منفرد. الدالتان `process-notification-event` و`process-notification-outbox` في المستودع تستخدمان ملفات مشتركة من `_shared`، لذلك انشرهما من مستودع Edge Functions أو انسخ واعمل تضمينًا لكود `_shared` داخل كل دالة قبل نشرهما عبر المحرر. لا تنشرهما حتى تراجع إعدادات Webhook وCron، فهما ليسا مطلوبين لتجربة الإرسال اليدوي.

## 4. معالج القوائم التلقائية

جدول `notification_outbox` يعالج Jobs مرارًا حتى خمس محاولات. أنشئ مجدولًا عبر Supabase Cron أو مزود جدولة خارجي يستدعي:

- الدالة: `process-notification-outbox`
- التكرار: كل دقيقة
- الهيدر: `x-notification-secret: <NOTIFICATION_WEBHOOK_SECRET>`

توجد database triggers للأحداث التالية، لكن migration الخاصة بأزرار النشر عطّلت قواعدها الافتراضية كي لا ترسل دون اختيار المشرف:

- `site_announcements`: إعلان جديد أو تفعيل إعلان
- `workers`: خدمة/عامل مهني جديد
- `pharmacies`: صيدلية جديدة
- `ambulance_status`: تحديث حالة الإسعاف

إشعارات أزرار النماذج تُرسل مباشرة عبر `send-notification`. لا تعِد تفعيل قواعد الأحداث أعلاه إلا إذا كنت تريد إرسالًا آليًا مستقلًا عن اختيار المشرف لكل تغيير.

## إشعارات الصلاة والأذكار المجدولة

هذه الدالة ترسل الإشعارات عبر OneSignal حتى عندما يكون الموقع مغلقًا. تستخدم مواقيت القاهرة المحسوبة بنفس معادلة الموقع، وترسل الأذكار بعد 15 دقيقة من الصلاة (ما عدا الشروق). مفاتيح الصلاة والأذكار في الموقع تُزامَن مع tags على كل جهاز مشترك، لذلك لا يستقبل الجهاز ما أوقفه من إعداداته. افتح الموقع بعد نشر التحديث مرة واحدة لتحديث tags الاشتراكات الحالية.

1. افتح **Edge Functions > Deploy a new function > Via Editor**.
2. اسم الدالة بالضبط: `send-prayer-notifications`.
3. استبدل محتوى `index.ts` كاملًا بنص [دالة إشعارات الصلاة](./supabase/functions/send-prayer-notifications/index.ts).
4. أنشئ سرًا عشوائيًا: افتح **SQL Editor > New query** وشغّل:

```sql
select gen_random_uuid()::text || gen_random_uuid()::text as prayer_cron_secret;
```

انسخ القيمة التي تظهر في نتيجة الاستعلام، ولا تضعها في ملف أو GitHub.
5. افتح **Edge Functions > Secrets** وأضف Secret اسمه `PRAYER_NOTIFICATION_CRON_SECRET`، ثم الصق القيمة المنسوخة.
6. لهذه الدالة وحدها، أوقف **Verify JWT**. الدالة تتحقق بدلًا من ذلك من الهيدر السري `x-prayer-cron-secret`، فلا تنشرها قبل إضافة السر.
7. من **Database > Extensions** فعّل `pg_cron` و`pg_net` إذا لم يكونا مفعّلين. افتح **Database > Vault** وأضف القيمة نفسها باسم `prayer_notification_cron_secret`.
8. افتح **SQL Editor > New query**، واستبدل `YOUR_PROJECT_REF` بمعرّف مشروع Supabase الظاهر في عنوان المشروع، و`YOUR_SUPABASE_ANON_KEY` بمفتاح `anon` أو `publishable` من **Project Settings > API Keys** (لا تستخدم `service_role`)، ثم شغّل النص:

```sql
select cron.unschedule(jobid)
from cron.job
where jobname = 'send-prayer-notifications';

select cron.schedule(
  'send-prayer-notifications',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/send-prayer-notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'YOUR_SUPABASE_ANON_KEY',
      'x-prayer-cron-secret',
      (select decrypted_secret
       from vault.decrypted_secrets
       where name = 'prayer_notification_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
```

9. تأكد أن المهمة موجودة:

```sql
select jobid, schedule, command
from cron.job
where jobname = 'send-prayer-notifications';
```

تُعاد المحاولة عند فشل الإرسال حتى خمس مرات، وتُمنع الرسالة المكررة لنفس الصلاة في نفس اليوم. افتراضي إزاحة المواقيت في الموقع هو صفر؛ تعديل الإزاحة يدويًا على جهاز واحد يظل محليًا ولا يغير موعد Push المركزي.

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
- `prayers`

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
