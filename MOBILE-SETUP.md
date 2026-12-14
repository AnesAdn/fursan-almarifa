# تشغيل فرسان المعرفة من هاتف Android فقط

هذا الدليل مخصص لمن يستخدم Termux على هاتفه ولا يملك حاسوباً.

## 1) فك ضغط المشروع

1. نزّل ملف `Fursan_AlMarifa_V1.zip` إلى مجلد Download.
2. افتح Termux وامنحه إذن الوصول إلى الملفات:

```bash
termux-setup-storage
pkg update -y
pkg install unzip git nodejs-lts -y
```

3. فك الضغط إلى مجلد المنزل:

```bash
cd ~/storage/downloads
unzip Fursan_AlMarifa_V1.zip -d ~/
cd ~/fursan-almarifa-v1
```

4. شغّل فحص المشروع:

```bash
npm test
```

ظهور سطري `OK` يعني أن فحوص بنك الأسئلة وبنية المشروع اجتازت الاختبار.

## 2) رفع المشروع إلى GitHub من الهاتف

1. أنشئ مستودعاً جديداً وفارغاً في GitHub باسم `fursan-almarifa`، ولا تضف README من GitHub عند الإنشاء.
2. من Termux داخل مجلد المشروع نفّذ، مع استبدال `USERNAME` باسم حساب GitHub:

```bash
git init
git branch -M main
git add .
git commit -m "Create Fursan Al-Marifa V1"
git remote add origin https://github.com/USERNAME/fursan-almarifa.git
git push -u origin main
```

قد يطلب GitHub تسجيل الدخول أو Personal Access Token عند الرفع.

## 3) تنزيل APK

بعد نجاح الرفع:

1. افتح مستودعك في GitHub من المتصفح.
2. افتح تبويب **Actions**.
3. اختر آخر تشغيل باسم **Build Fursan Al-Marifa V1 Android APK**.
4. في قسم Artifacts اضغط `fursan-almarifa-v1-debug-apk` لتنزيله.
5. فك ضغط الملف وثبّت `app-debug.apk`.

إذا فشل البناء، افتح سجل التشغيل وانسخ رسالة الخطأ الأخيرة؛ لا تعدّل Gradle عشوائياً.

## 4) تجربة اللعبة قبل إعداد الميدان الجماعي

بعد التثبيت، جرّب جولة من الشاشة الرئيسية. بنك الأسئلة والنقاط والملف الشخصي تعمل محلياً. يمكن استخدام GitHub Pages لمعاينة نسخة الويب، لكن APK التجريبي هو الأفضل لاختبارها كتطبيق Android.

## تنبيه

لا ترفع ملفات مفاتيح توقيع Android أو كلمات مرور أو مفاتيح Firebase الإدارية إلى GitHub. إعداد Firebase العادي للمشروع لا يتطلب أي مفتاح Admin.
