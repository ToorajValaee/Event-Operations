# سامانه جامع مدیریت رویدادها و غرفه‌داران (EventOps)

سامانه یکپارچه و مدرن مدیریت رویدادها، نمایشگاه‌ها، ارزیابی و رتبه‌بندی غرفه‌داران، کاتالوگ دیجیتال و پنل اختصاصی غرفه‌دار و دبیرخانه اجرایی.

---

## 🌟 ویژگی‌های کلیدی (Key Features)

### ۱. کاتالوگ رویداد و تقویم شمسی
- نمایش تقویم شمسی رویدادها با قابلیت فیلتر بر اساس دسته‌بندی و وضعیت برگزاری.
- شمارش معکوس اختصاصی تا آغاز یا پایان هر رویداد.
- نمایش سالن‌ها، شماره و موقعیت تخصیص‌یافته غرفه‌ها.

### ۲. پنل اختصاصی غرفه‌داران (Vendor Portal)
- **پروفایل و هویت برند**: ثبت مشخصات تجاری، صنف تخصصی، وب‌سایت، معرفی شرکت و مدیریت لوگوی برند.
- **ثبت‌نام در رویدادها**: انتخاب سالن، نوع غرفه (استاندارد، خودساز، جزیره) و ملزومات فنی (برق، اینترنت، سازه و...).
- **امضای دیجیتال و قرارداد**: مشاهده مفاد تعهدنامه رسمی سالن و ثبت امضای الکترونیک نماینده تام‌الاختیار.
- **امنیت اطلاعات**: قفل هوشمند شماره همراه احرازشده پس از ثبت‌نام اولیه به دلایل حقوقی و امنیتی.

### ۳. پنل دبیرخانه و مدیریت رویدادها (Admin & Management)
- **داشبورد وضعیت**: بررسی، تایید نهایی، ارجاع جهت اصلاح مدارک و رد درخواست‌های ثبت‌نام.
- **تخصیص غرفه**: انتساب شماره غرفه به غرفه‌داران تاییدشده همراه با ارسال خودکار پیامک اطلاع‌رسانی.
- **تنظیمات پویا برای هر رویداد**:
  - مدیریت سالن‌ها و موقعیت‌های استقرار (Booth Locations & Zones).
  - مدیریت انواع غرفه‌ها و تعرفه‌های ریالی (Booth Types & Pricing).
  - مدیریت تجهیزات و امکانات قابل سفارش (Facilities & Equipment).
- **شاخص‌های بصری**: ستون‌های بررسی وضعیت آپلود لوگوی برند و امضای تعهدنامه رسمی.

### ۴. سیستم رتبه‌بندی و ارزیابی غرفه‌ها
- ثبت نظر و امتیاز کلی یک تا پنج ستاره برای غرفه‌های تأییدشده.
- محاسبه میانگین امتیاز و نمایش ستاره‌های کیفی در کاتالوگ عمومی.

---

## 🛠 فناوری‌های استفاده‌شده (Tech Stack)

- **فرانت‌اند**: React 19، TypeScript، Vite، Tailwind CSS (v4)، Lucide Icons، Motion
- **بک‌اند**: Express.js، TypeScript (`tsx`)، RESTful APIs
- **پایگاه‌داده و زیرساخت**: PostgreSQL (پشتیبانی از کانتینر Docker و پایگاه داده ریموت)، Redis جهت کشینگ
- **ذخیره‌سازی فایل**: سازگار با S3 / MinIO Object Storage
- **پیامک و OTP**: احراز هویت پیامکی از طریق سرویس SMS.ir (با قابلیت شبیه‌سازی در محیط آزمایشی)
- **توسعه آینده**: گزارش‌های تحلیلی و هوش مصنوعی جزو امکانات عملیاتی فعلی نیستند.

---

## 🚀 راهنمای نصب و راه‌اندازی (Getting Started)

### پیش‌نیازها
- **Node.js** نسخه ۲۲ یا بالاتر
- **npm** (lockfile: package-lock.json)
- اختیاری: **Docker** و **Docker Compose** (جهت راه‌اندازی سریع پایگاه داده و MinIO)

### ۱. کلون مخزن (Clone the repository)
```bash
git clone https://github.com/ToorajValaee/Event-Operations.git
cd Event-Operations
```

### ۲. نصب وابستگی‌ها (Install Dependencies)
```bash
npm install
```

### ۳. تنظیم متغیرهای محیطی (Environment Variables)
یک کپی از فایل `.env.example` ایجاد کرده و مقادیر لازم را تکمیل نمایید:
```bash
cp .env.example .env
```

نمونه متغیرهای اصلی:
```env
PORT=3000
DATABASE_URL="postgresql://user:password@localhost:5432/events_db"
REDIS_URL="redis://localhost:6379"
SMS_IR_API_KEY=""
ADMIN_SECRET_KEY="<unique-admin-password>"
JWT_SECRET="<random-secret-at-least-32-bytes>"
```

### ۴. اجرای برنامه در حالت توسعه (Development Mode)
```bash
npm run dev
```
برنامه در آدرس `http://localhost:3000` در دسترس خواهد بود.

### ۵. ساخت نسخه نهایی (Production Build)
```bash
npm run build
npm start
```

---

## 🐳 اجرای سریع با داکر (Docker Compose)
برای راه‌اندازی سریع پایگاه‌داده، کش ردیس و MinIO:
```bash
docker-compose up -d
```

---

## 📄 مالکیت معنوی و لایسنس (License & Commercial Rights)
این پروژه نرم‌افزاری کاملاً اختصاصی (Proprietary) است و کلیه حقوق مادی، معنوی و توسعه تجاری آن برای **تورج ولائی (Tooraj Valaee)** محفوظ می‌باشد (**All Rights Reserved**).

- این اطلاعیه برای نسخه فعلی و نسخه‌های اختصاصی بعدی است؛ مجوزهای نسخه‌های قبلی و مجوزهای اجزای شخص ثالث به قوت خود باقی می‌مانند. استفاده از نسخه فعلی تابع مجوز کتبی جداگانه است.
- جهت دریافت لایسنس تجاری، مشاوره، استقرار سازمانی یا همکاری تجاری:
  - **صاحب اثر**: تورج ولائی (Tooraj Valaee)
  - **ایمیل تماس**: `Tooraj.Valaee@gmail.com`
  - مشاهده جزئیات متن لایسنس در فایل [LICENSE](LICENSE).

### Security and operational setup

- Set `JWT_SECRET` to a cryptographically random value (at least 32 bytes). Set a unique `ADMIN_SECRET_KEY` only if direct administrator login is required.
- Configure a working SMS.ir API key and OTP template for production. Failed sends never issue a usable OTP or expose test codes in production.
- `ADMIN_PHONES` seeds administrators only when no administrator exists. Manage subsequent permissions from the administrator panel.
- PostgreSQL is authoritative when `DATABASE_URL` is configured; startup and database errors do not silently switch to JSON. Explicit local JSON mode is for single-instance development or deployments without a database.
- Persist and back up `/app/data` (including private documents and local uploads).
- New vendor documents require owner or administrator authentication. Existing documents that were previously uploaded directly to a public MinIO bucket or public file URL need a separate migration and storage-access review.
- Keep a single app instance until shared/distributed rate limiting and transactional capacity enforcement are implemented. Configure `TRUST_PROXY_HOPS=1` only when exactly one trusted reverse proxy is the sole path to the application; otherwise leave unset.
- Run `npm run lint`, `npm test` and `npm run build` before publishing. Install Chromium with `npx playwright install chromium`, then run `npm run test:e2e` to exercise real browser/UI workflows against an isolated API instance. These tests are also enforced by CI and the manual image publication workflow.
- Brand profiles persist before registration and are updated atomically with the exhibitor’s existing records. New contract signatures preserve the event terms actually accepted; historical signatures without a recorded snapshot remain explicitly identified as legacy.
- PWA installation and offline shell are supported; fresh data and mutations require connectivity. Authenticated API responses are not stored in the service-worker cache.
