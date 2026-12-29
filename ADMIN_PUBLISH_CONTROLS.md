# إشعارات إجراءات الإدارة

تعمل عمليات الإدارة كالمعتاد: الحفظ والإضافة والتعديل والحذف تحدّث قاعدة البيانات، وتظهر التغييرات في الموقع. خيار **إرسال إشعار للمشتركين** اختياري لكل إجراء ولا يغيّر طريقة حفظ البيانات. بعد الحذف يظهر سؤال منفصل لإرسال إشعار عن الحذف.

أزيلت خيارات النشر والإخفاء الجديدة. لا تشغّل migration القديمة [20261229170000_admin_publish_controls.sql](./supabase/migrations/20261229170000_admin_publish_controls.sql). إذا كنت قد شغّلتها بالفعل، انسخ وشغّل النص الكامل في [migration استعادة القراءة العامة](./supabase/migrations/20261229173000_admin_notification_only.sql) من **Supabase Dashboard > SQL Editor**. هذه migration تعيد ظهور السجلات الموجودة للزوار ولا تحذف بيانات أو أعمدة.

إذا لم تكن قد جهّزت جداول الإشعارات من قبل، شغّل أولًا [migration نظام الإشعارات](./supabase/migrations/20261229000000_notification_system.sql) في SQL Editor.

لإرسال الإشعارات من لوحة الإدارة، انشر Edge Function باسم `send-notification` من **Supabase Dashboard > Edge Functions > Deploy a new function > Via Editor**، والصق محتوى [ملف الدالة](./supabase/functions/send-notification/index.ts). فعّل **Verify JWT**. أضف في **Edge Functions > Secrets** سرًا باسم `FISHA_SERVICE_ROLE_KEY` وقيمته Secret key الخاص بمشروع Supabase. لا تستخدم اسمًا يبدأ بـ`SUPABASE_`؛ قيمة `SUPABASE_URL` يوفرها Supabase تلقائيًا. تحتفظ OneSignal بمفتاحي `ONESIGNAL_APP_ID` و`ONESIGNAL_REST_API_KEY` في Supabase Secrets فقط، ولا تضع أي مفتاح سري في الواجهة أو ملفات GitHub.

إذا أعادت الدالة `ADMIN_LOOKUP_FAILED`، شغّل [migration صلاحيات الدالة](./supabase/migrations/20261229182000_notification_service_role_grants.sql) من **Supabase Dashboard > SQL Editor**. تمنح هذه migration دور `service_role` الصلاحيات المطلوبة لقراءة إعدادات الإشعارات وتسجيل الحملات فقط.

إذا فشل الإرسال بعد نجاح الحفظ، تعرض الواجهة سبب الخطأ الذي أعادته Edge Function. تأكد أيضًا من أن المستخدم مسؤول، وأن الفئة مفعّلة في `notification_settings`، وأن أجهزة المشتركين مسجلة للفئة المطلوبة.
