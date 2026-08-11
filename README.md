# PLCRAFT Chatroom — Cloudflare Edition

نسخه اول یک Chatroom کامل با:
- ثبت‌نام و ورود Username/Password
- Profile و Avatar URL
- Chat Real-time با WebSocket
- Voice Chat مبتنی بر WebRTC + signaling
- Mute / Unmute
- Kick / Ban / Unban
- Report
- Roleهای user / mod / admin
- Themeهای purple / blue / yellow / light / dark
- Cloudflare Worker + D1 + Durable Objects

## پیش‌نیاز
Node.js 18+ و حساب Cloudflare.

## نصب
```bash
npm install
npx wrangler login
```

## ساخت D1
```bash
npx wrangler d1 create plcraft-chat-db
```
شناسه دیتابیس را در `wrangler.toml` جایگزین `database_id = "PASTE_D1_DATABASE_ID_HERE"` کنید.

## اجرای schema
برای production:
```bash
npx wrangler d1 execute plcraft-chat-db --remote --file=./schema.sql
```

برای local:
```bash
npx wrangler d1 execute plcraft-chat-db --local --file=./schema.sql
```

## تنظیم secret
برای تعیین کلید ساخت اولین admin:
```bash
npx wrangler secret put ADMIN_BOOTSTRAP_KEY
```

در صفحه ثبت‌نام، این کلید را فقط برای اولین/ادمین‌های مورد اعتماد استفاده کنید. این کلید را داخل frontend قرار ندهید.

## اجرای محلی
```bash
npx wrangler dev
```

## Deploy
```bash
npx wrangler deploy
```

بعد از deploy، آدرس Worker را باز کنید.

## نکته Voice
Voice از WebRTC استفاده می‌کند و Worker/Durable Object فقط signaling را انجام می‌دهد. این نسخه برای شروع از مدل mesh استفاده می‌کند؛ برای تعداد بسیار زیاد کاربران همزمان، بعداً بهتر است SFU اضافه شود.
