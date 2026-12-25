import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { db } from './db.js';
import { cache } from './redis.js';
import { storage } from './storage.js';
import { sendOtpSms, notifyVendorRequestCreated, notifyVendorStatusChanged } from './sms.js';
import { signJwt, verifyJwt } from './auth.js';
import { normalizePhone, textField, validUrl, validShamsi, validList, validDocuments, isRecord, REGISTRATION_STATUSES, SPONSOR_STATUSES, SPONSOR_TIERS } from './validation.js';
import { eventContractText } from '../src/utils/registration.js';
import { toEnglishDigits, getEventStatus } from '../src/utils/shamsi.js';
import type { EventItem, VendorRegistration, VendorReview, User, SponsorItem, SponsorStatus } from '../src/types.js';

export const apiRouter = Router();
// A single instance serializes mutating business operations to avoid conflicting
// registrations, approvals, assignments, ratings and admin changes.
let mutationQueue = Promise.resolve();
const serialize = (handler: (req:Request,res:Response) => Promise<unknown>) =>
  (req:Request,res:Response,next:NextFunction) => {
    const previous=mutationQueue;
    const run=previous.then(async () => {
      if (res.destroyed) return;
      const authenticated = res.locals.user;
      if (authenticated) {
        const current = await db.getUserById(authenticated.id);
        if (!current || current.role!==authenticated.role || current.phone!==authenticated.phone) {
          res.status(401).json({error:'نشست نامعتبر است'});
          return;
        }
        res.locals.user={...current};
      }
      await handler(req,res);
    });
    mutationQueue=run.then(()=>{},()=>{});
    run.catch(next);
  };

const rateLimits = new Map<string, {count:number, until:number}>();
function limited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  // Bound memory use without retaining expired entries.
  for (const [k,v] of rateLimits) if (v.until <= now) rateLimits.delete(k);
  if (!rateLimits.has(key) && rateLimits.size >= 10000) return true;
  const entry = rateLimits.get(key) || {count:0, until:now+windowMs};
  rateLimits.set(key, entry);
  return ++entry.count > limit;
}
function limitByIp(name: string, count: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (limited(name + ':' + req.ip, count, windowMs)) return res.status(429).json({error:'تعداد درخواست‌ها بیش از حد مجاز است'});
    next();
  };
}

apiRouter.use(async (req, res, next) => {
  try {
    await db.ready;
    res.setHeader('Cache-Control', 'no-store');
    const header = req.headers.authorization;
    const payload = header?.startsWith('Bearer ') ? verifyJwt(header.slice(7)) : null;
    const user = payload ? await db.getUserById(payload.id) : null;
    // Previously issued tokens must not inherit a later elevation or survive demotion.
    res.locals.user = user && payload && user.phone === payload.phone && user.role === payload.role ? {...user} : null;
    if (header?.startsWith('Bearer ') && !res.locals.user && !req.path.startsWith('/auth/')) return res.status(401).json({error:'نشست کاربری نامعتبر است'});
    next();
  } catch(error) { next(error); }
});

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!res.locals.user) return res.status(401).json({error:'ورود به سامانه الزامی است'});
  next();
}
function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (res.locals.user?.role !== 'admin') return res.status(403).json({error:'دسترسی مدیریت الزامی است'});
  next();
}
const publicVendor = (v: VendorRegistration) => {
  const {phone,email,documents,signedBy,signedAt,signedContractText,adminNotes,userId,isContractSigned,...safe} = v;
  return safe;
};
const publicSponsor = (s: SponsorItem) => {
  const {phone,email,contactPerson,budgetProposal,message,adminNotes,...safe} = s;
  return safe;
};
const otpSessions = new Map<string,{code:string;expires:number;attempts:number;ready:boolean}>();
const secretMatches = (input: string, expected: string) => {
  if (!expected) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a,b);
};
const error400 = (res: Response) => res.status(400).json({error:'اطلاعات ارسالی نامعتبر است'});
const validInt = (v: unknown, min: number, max: number) => Number.isInteger(v) && Number(v) >= min && Number(v) <= max;
const optionalText = (v: unknown, max: number) => v === undefined || textField(v,max);
const optionalEmail = (v:unknown) => v===undefined || (typeof v==='string' && (!v.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())));
const optionalUrl = (v: unknown) => v === undefined || validUrl(v);
const validBoothTypes = (v: unknown) => Array.isArray(v) && v.length <= 100 && new Set(v.map(t=>t?.id)).size===v.length && new Set(v.map(t=>t?.title)).size===v.length && v.every(t =>
  isRecord(t) && textField(t.id,100,true) && textField(t.title,50,true) && optionalText(t.price,100) && optionalText(t.description,1000));
function validateEventInput(body: any, create: boolean) {
  if (!isRecord(body)) return false;
  for (const [key,max] of Object.entries({title:255,location:1000,category:100,description:10000,boothPrice:100,rulesAndInstructions:10000,contractTemplateText:20000})) {
    if (body[key] !== undefined || (create && ['title','location'].includes(key))) {
      if (!textField(body[key],max,['title','location'].includes(key))) return false;
    }
  }
  return (body.shamsiStartDate === undefined ? !create : validShamsi(body.shamsiStartDate))
    && (body.durationDays === undefined || validInt(body.durationDays,1,365))
    && (body.maxBooths === undefined || validInt(body.maxBooths,1,100000))
    && optionalUrl(body.bannerUrl)
    && (body.gallery === undefined || (Array.isArray(body.gallery) && body.gallery.length <= 100 && body.gallery.every(v=>validUrl(v,false))))
    && (body.boothLocations === undefined || validList(body.boothLocations))
    && (body.boothRequirements === undefined || validList(body.boothRequirements))
    && (body.boothTypes === undefined || validBoothTypes(body.boothTypes));
}
function validateVendorInput(body: any, create: boolean) {
  if (!isRecord(body)) return false;
  const required = ['brandName','guildGroup'];
  for (const [key,max] of Object.entries({brandName:255,guildGroup:100,description:10000,email:100,selectedLocation:255,boothType:50,signedBy:255,assignedBoothNumber:100,adminNotes:10000})) {
    if (body[key] !== undefined || (create && required.includes(key))) {
      if (!textField(body[key],max,required.includes(key))) return false;
    }
  }
  // Existing projects stored links without a scheme; accept a bare hostname by prefixing https.
  if (typeof body.website === 'string' && body.website.trim() && !/^[a-z][a-z0-9+.-]*:/i.test(String(body.website).trim()) && !body.website.startsWith('/')) body.website = 'https://' + body.website.trim();
  return (body.website === undefined ? !create : textField(body.website,255,true) && validUrl(body.website,false) && /^https?:\/\//i.test(String(body.website).trim()))
    && optionalEmail(body.email)
    && optionalUrl(body.logoUrl)
    && (body.documents === undefined || validDocuments(body.documents))
    && (body.requestedFacilities === undefined || validList(body.requestedFacilities))
    && (body.status === undefined || REGISTRATION_STATUSES.includes(body.status as any))
    && (body.isContractSigned === undefined || (typeof body.isContractSigned === 'boolean' && (!body.isContractSigned || textField(body.signedBy,255,true))));
}

// -------------------------------------------------------------
// 1. Healthcheck & Config
// -------------------------------------------------------------
apiRouter.get('/health', async (req: Request, res: Response) => {
  try { await db.checkHealth(); res.json({status:'ok',time:new Date().toISOString()}); } catch { res.status(503).json({status:'unavailable'}); }
});

apiRouter.get('/config', (req: Request, res: Response) => {
  res.json({
    platformName: process.env.PLATFORM_NAME || process.env.VITE_PLATFORM_NAME || 'طهرون ایونتس',
  });
});

// -------------------------------------------------------------
// 2. Authentication with SMS.ir OTP
// -------------------------------------------------------------
apiRouter.post('/auth/send-otp', limitByIp('otp-send',30,180000), async (req: Request, res: Response) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return error400(res);
    const now = Date.now();
    for (const [key,session] of otpSessions) if (session.expires <= now) otpSessions.delete(key);
    if (limited('otp-phone:' + phone, 3, 180000) || (!otpSessions.has(phone) && otpSessions.size >= 10000)) {
      return res.status(429).json({error:'تعداد درخواست‌های کد تأیید بیش از حد مجاز است'});
    }
    const code = crypto.randomInt(10000,100000).toString();
    const session = {code,expires:now+180000,attempts:0,ready:false};
    otpSessions.set(phone,session);
    const result = await sendOtpSms(phone,code);
    // A later concurrent request supersedes this one.
    if (otpSessions.get(phone) !== session) return res.status(409).json({error:'کد جدیدتر درخواست شده است'});
    if (!result.success || (process.env.NODE_ENV === 'production' && result.isSimulated)) {
      otpSessions.delete(phone);
      return res.status(503).json({error:'ارسال کد تأیید ناموفق بود، مجدداً تلاش کنید'});
    }
    session.ready = true;
    res.json({success:true,message:result.message,expiresIn:Math.max(0,Math.floor((session.expires-Date.now())/1000)),devCode:process.env.NODE_ENV === 'production' ? undefined : result.devCode,isSimulated:result.isSimulated});
  } catch (error) {
    console.error('Error sending OTP');
    res.status(500).json({error:'خطا در ارسال کد تایید پیامکی'});
  }
});

apiRouter.post('/auth/verify-otp', limitByIp('otp-verify',60,180000), serialize(async (req: Request, res: Response) => {
  try {
    const {role = 'vendor', fullName = ''} = req.body || {};
    const phone = normalizePhone(req.body?.phone);
    const code = typeof req.body?.code === 'string' ? toEnglishDigits(req.body.code).trim() : '';
    if (!phone || !/^\d{5}$/.test(code) || !textField(fullName,255)) return error400(res);
    const session = otpSessions.get(phone);
    if (!session || session.expires <= Date.now() || !session.ready) return res.status(400).json({error:'کد تأیید نادرست یا منقضی شده است'});
    if (++session.attempts >= 5 || session.code === code) otpSessions.delete(phone);
    if (session.code !== code) return res.status(400).json({error:'کد تأیید نادرست یا منقضی شده است'});
    let user = await db.getUserByPhone(phone);
    if (!user) {
      user = await db.saveUser({id:crypto.randomUUID(),phone,fullName:fullName.trim() || 'نماینده غرفه',role:role === 'visitor' ? 'visitor' : 'vendor',createdAt:new Date().toISOString()});
    }
    res.json({success:true,user,token:signJwt(user),message:'ورود با موفقیت انجام شد'});
  } catch (error) {
    console.error('Error verifying OTP');
    res.status(500).json({error:'خطا در بررسی کد تایید'});
  }
}));

// Admin Direct Login using ADMIN_SECRET_KEY (Master Password)
apiRouter.post('/auth/admin-login', limitByIp('admin-login',10,180000), serialize(async (req: Request, res: Response) => {
  try {
    const { phone, secretKey, fullName = '' } = req.body;
    if (!normalizePhone(phone) || !textField(secretKey,1024,true) || !textField(fullName,255)) {
      return res.status(400).json({ error: 'شماره موبایل و کلید امنیتی مدیریت الزامی است' });
    }

    const cleanPhone = normalizePhone(phone)!;
    const cleanSecret = secretKey.trim();
    const expectedSecret = (process.env.ADMIN_SECRET_KEY || '').trim();

    if (!secretMatches(cleanSecret, expectedSecret)) {
      return res.status(401).json({ error: 'کلید امنیتی مدیریت (Admin Secret Key) نادرست است' });
    }

    // Find or create admin user in database
    let user = await db.getUserByPhone(cleanPhone);
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        phone: cleanPhone,
        fullName: fullName.trim() || 'مدیریت سامانه',
        role: 'admin',
        createdAt: new Date().toISOString(),
      };
      await db.saveUser(user);
    } else if (user.role !== 'admin') {
      user.role = 'admin';
      if (fullName.trim()) user.fullName = fullName.trim();
      await db.saveUser(user);
    }

    // Sign JWT token valid for 30 days
    const token = signJwt({
      id: user.id,
      phone: user.phone,
      role: 'admin',
      fullName: user.fullName,
    });

    res.json({
      success: true,
      user,
      token,
      message: 'ورود مدیر با کلید امنیتی با موفقیت انجام شد',
    });
  } catch (error) {
    console.error('Error in admin secret key login:', error);
    res.status(500).json({ error: 'خطا در ورود مدیر با کلید امنیتی' });
  }
}));

apiRouter.get('/auth/me', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    if (!token) {
      return res.status(401).json({ error: 'توکن احراز هویت ارائه نشده است' });
    }

    const payload = verifyJwt(token);
    if (!payload) {
      return res.status(401).json({ error: 'نشست کاربری منقضی یا نامعتبر شده است' });
    }

    const user = res.locals.user;
    if (!user) return res.status(401).json({ error: 'User no longer exists' });

    // Refresh token
    const freshToken = signJwt({
      id: user.id,
      phone: user.phone,
      role: user.role,
      fullName: user.fullName,
    });

    res.json({
      success: true,
      user,
      token: freshToken,
    });
  } catch (error) {
    console.error('Error restoring session in /auth/me:', error);
    res.status(500).json({ error: 'خطا در بازیابی نشست کاربری' });
  }
});

// -------------------------------------------------------------
// 3. Events Management
// -------------------------------------------------------------
apiRouter.get('/events', async (req: Request, res: Response) => {
  try {
    // Registration availability must reflect committed requests, not a stale cache.
    const events = await db.getEvents();
    res.json(events);
  } catch (error) {
    console.error('Error fetching events:', error);
    res.status(500).json({ error: 'خطا در دریافت لیست رویدادها' });
  }
});

apiRouter.get('/events/:id', async (req: Request, res: Response) => {
  try {
    const event = await db.getEventById(req.params.id);
    if (!event) {
      return res.status(404).json({ error: 'رویداد یافت نشد' });
    }
    res.json(event);
  } catch (error) {
    res.status(500).json({ error: 'خطا در دریافت رویداد' });
  }
});

apiRouter.post('/events', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    if (!validateEventInput(req.body,true)) return error400(res);
    const {
      title,
      category,
      shamsiStartDate,
      durationDays,
      location,
      description,
      bannerUrl,
      maxBooths,
      boothPrice,
      rulesAndInstructions,
      contractTemplateText,
      boothLocations,
      boothTypes,
      boothRequirements,
    } = req.body;

    if (!title || !shamsiStartDate || !location) {
      return res.status(400).json({ error: 'نام رویداد، تاریخ شمسی و محل برگزاری الزامی است' });
    }

    const newEvent: EventItem = {
      id: crypto.randomUUID(),
      title: title.trim(),
      category: category?.trim() || 'عمومی',
      shamsiStartDate: toEnglishDigits(shamsiStartDate).trim(),
      durationDays: Number(durationDays) || 1,
      location: location.trim(),
      description: description?.trim() || '',
      bannerUrl: bannerUrl || 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=1200&q=80',
      maxBooths: Number(maxBooths) || 50,
      boothPrice: boothPrice || 'توافقی',
      rulesAndInstructions: rulesAndInstructions || '',
      contractTemplateText: contractTemplateText || '',
      boothLocations: Array.isArray(boothLocations) && boothLocations.length > 0 ? boothLocations : ['سالن اصلی', 'سالن شماره ۲', 'محوطه باز'],
      boothTypes: Array.isArray(boothTypes) && boothTypes.length > 0 ? boothTypes : [
        { id: 'standard', title: 'استاندارد', price: boothPrice || '۱۰,۰۰۰,۰۰۰ تومان', description: 'پارتیشن و روشنایی' },
        { id: 'special', title: 'خودساز (ویژه)', price: '۱۸,۰۰۰,۰۰۰ تومان', description: 'دکوراسیون سفارشی' },
        { id: 'island', title: 'جزیره (۴ طرف باز)', price: '۲۵,۰۰۰,۰۰۰ تومان', description: 'دید کامل' }
      ],
      boothRequirements: Array.isArray(boothRequirements) && boothRequirements.length > 0 ? boothRequirements : [
        'برق تک‌فاز ۱۶ آمپر استاندارد',
        'برق سه‌فاز صنعتی',
        'اینترنت فیبر نوری اختصاصی',
        'میز کانتر و صندلی پرسنلی',
        'استند و رول‌آپ تبلیغاتی',
        'اسپات‌لایت و نورپردازی موضعی'
      ],
      createdAt: new Date().toISOString(),
    };

    await db.saveEvent(newEvent);
    // Invalidate events cache
    await cache.del('cache:events:all');

    res.status(201).json({ success: true, event: newEvent });
  } catch (error) {
    console.error('Error creating event:', error);
    res.status(500).json({ error: 'خطا در ایجاد رویداد جدید' });
  }
}));

apiRouter.patch('/events/:id', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await db.getEventById(id);
    if (!existing) {
      return res.status(404).json({ error: 'رویداد یافت نشد' });
    }

    if (!validateEventInput(req.body,false)) return error400(res);
    const allowed = ['title','category','shamsiStartDate','durationDays','location','description','bannerUrl','maxBooths','boothPrice','rulesAndInstructions','contractTemplateText','boothLocations','boothTypes','boothRequirements','gallery'];
    const updates = Object.fromEntries(allowed.filter(k => req.body[k] !== undefined).map(k=>[k,req.body[k]]));
    if (updates.shamsiStartDate) updates.shamsiStartDate = toEnglishDigits(updates.shamsiStartDate);
    if (updates.maxBooths !== undefined && (await db.getVendors(id)).filter(v=>v.status!=='rejected').length > updates.maxBooths) return res.status(409).json({error:'ظرفیت کمتر از تعداد درخواست‌های فعال است'});
    const updated = await db.updateEvent(id, updates);
    await cache.del('cache:events:all');
    res.json({ success: true, event: updated });
  } catch (error) {
    console.error('Error updating event:', error);
    res.status(500).json({ error: 'خطا در به‌روزرسانی رویداد' });
  }
}));

apiRouter.delete('/events/:id', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!(await db.deleteEvent(id))) return res.status(404).json({error:'رویداد یافت نشد'});
    await cache.del('cache:events:all');
    res.json({ success: true, message: 'رویداد با موفقیت حذف شد' });
  } catch (error) {
    console.error('Error deleting event:', error);
    res.status(500).json({ error: 'خطا در حذف رویداد' });
  }
}));

// -------------------------------------------------------------
// 4. Vendors & Registrations
// -------------------------------------------------------------
apiRouter.get('/events/:id/vendors', async (req: Request, res: Response) => {
  try {
    const all = await db.getVendors(req.params.id);
    const approved = all.filter((v) => v.status === 'approved');
    res.json(approved.map(publicVendor));
  } catch (error) {
    res.status(500).json({ error: 'خطا در دریافت غرفه‌داران رویداد' });
  }
});

apiRouter.get('/vendors', async (req: Request, res: Response) => {
  try {
    const { eventId, status, userId } = req.query;
    let vendors = await db.getVendors(eventId as string | undefined);
    if (userId) {
      vendors = vendors.filter((v) => v.userId === userId);
    }
    if (status) {
      vendors = vendors.filter((v) => v.status === status);
    }
    res.json(res.locals.user?.role === 'admin' ? vendors : vendors.filter(v => v.status === 'approved' || v.userId === res.locals.user?.id).map(v => v.userId === res.locals.user?.id ? v : publicVendor(v)));
  } catch (error) {
    res.status(500).json({ error: 'خطا در دریافت لیست غرفه‌داران' });
  }
});

async function documentsAllowed(documents: {url:string}[], owner: string) {
  const prior = new Set([...(await db.getVendors()).filter(v=>v.userId===owner).flatMap(v=>(v.documents||[]).map(d=>d.url)), ...((await db.getVendorProfile(owner))?.documents||[]).map(d=>d.url)]);
  return documents.every(d=>prior.has(d.url) || (d.url.startsWith('/api/private-files/'+owner+'/') && storage.hasPrivate(owner,d.url.split('/').pop()!)));
}

// A brand profile is durable even before the first event registration.
apiRouter.get('/vendor-profile',requireAuth,async (req,res,next)=>{
  try {res.json({profile:await db.getVendorProfile(res.locals.user.id)});} catch(error){next(error);}
});
apiRouter.put('/vendor-profile',requireAuth,serialize(async(req,res)=>{
  if (!validateVendorInput(req.body,true)) return error400(res);
  const {brandName,guildGroup,description='',email='',website,logoUrl='',documents=[]}=req.body;
  if (!(await documentsAllowed(documents,res.locals.user.id))) return error400(res);
  const profile=await db.saveVendorProfile(res.locals.user.id,{brandName:brandName.trim(),guildGroup:guildGroup.trim(),description:description.trim(),email:email.trim(),website:website.trim(),logoUrl:logoUrl.trim(),documents});
  res.json({success:true,profile});
}));

// Registration endpoint (supports both /vendors and /vendors/register)
const handleVendorRegistration = async (req: Request, res: Response) => {
  try {
    if (!validateVendorInput(req.body,true)) return error400(res);
    const {
      eventId,
      userId,
      brandName,
      guildGroup,
      description,
      phone,
      email,
      website,
      logoUrl,
      documents = [],
      boothType = 'standard',
      selectedLocation = '',
      requestedFacilities = [],
      isContractSigned = false,
      signedBy = '',
      signedAt = '',
    } = req.body;

    if (!textField(eventId,64,true) || !brandName || !guildGroup) {
      return res.status(400).json({ error: 'انتخاب رویداد، نام برند و صنف/گروه الزامی است' });
    }

    if (documents.length && !(await documentsAllowed(documents,res.locals.user.id))) return error400(res);
    const event = await db.getEventById(eventId);
 if(!event) return res.status(404).json({error:'رویداد یافت نشد'});
 if(isContractSigned && req.body.acceptedContractText !== eventContractText(event)) return res.status(409).json({error:'متن تعهدنامه تغییر کرده است؛ اطلاعات رویداد را به‌روز کنید و دوباره تأیید نمایید.'});
 if(getEventStatus(event.shamsiStartDate,event.durationDays)==='past') return res.status(409).json({error:'مهلت ثبت نام رویداد پایان یافته است'});
 if(event.boothLocations?.length && !event.boothLocations.includes(selectedLocation)) return error400(res);
 if(event.boothTypes?.length && !event.boothTypes.some(t=>t.title===boothType || t.id===boothType)) return error400(res);
 if(Array.isArray(event.boothRequirements) && requestedFacilities.some((f:string)=>!event.boothRequirements!.includes(f))) return error400(res);
 const registrations = await db.getVendors(eventId);
 if(registrations.filter(v=>v.status !== 'rejected').length >= event.maxBooths) return res.status(409).json({error:'ظرفیت ثبت‌نام رویداد تکمیل شده است'});
 if(registrations.some(v=>v.userId === res.locals.user.id)) return res.status(409).json({error:'برای این رویداد قبلاً درخواست ثبت کرده‌اید'});
 const cleanWebsite = (website || '').trim();
    if (!cleanWebsite) {
      return res.status(400).json({ error: 'آدرس وب‌سایت یا پیج شبکه اجتماعی (اینستاگرام، لینکدین و...) الزامی است' });
    }

    const cleanLogo = (logoUrl || '').trim();
    const hasRealLogo = Boolean(cleanLogo && cleanLogo.length > 5);

    const newVendor: VendorRegistration = {
      id: crypto.randomUUID(),
      eventId,
      userId: res.locals.user.id,
      brandName: brandName.trim(),
      guildGroup: guildGroup.trim(),
      description: description?.trim() || '',
      phone: res.locals.user.phone,
      email: email?.trim() || '',
      website: cleanWebsite,
      logoUrl: hasRealLogo ? cleanLogo : '',
      hasLogo: hasRealLogo,
      documents: Array.isArray(documents) ? documents : [],
      boothType: boothType || 'standard',
      selectedLocation: selectedLocation?.trim() || '',
      requestedFacilities: Array.isArray(requestedFacilities) ? requestedFacilities : [],
      assignedBoothNumber: '',
      isContractSigned: Boolean(isContractSigned),
      signedBy: isContractSigned ? signedBy.trim() : '',
      signedContractText: isContractSigned ? eventContractText(event) : undefined,
      signedAt: isContractSigned ? new Date().toISOString() : '',
      status: 'pending', // Starts pending admin approval
      adminNotes: 'در انتظار بررسی مدارک، پیج/وب‌سایت و جانمایی توسط دبیرخانه رویداد',
      ratingAverage: 0,
      ratingCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await db.saveVendor(newVendor);
    await cache.del('cache:events:all');

    // Trigger SMS Notifications: 1 to vendor, 1 to all admins in the database (asynchronous)
    Promise.all([
      db.getEventById(eventId),
      db.getAdminPhones(),
    ]).then(([ev, adminPhones]) => {
      notifyVendorRequestCreated({
        vendorPhone: newVendor.phone,
        brandName: newVendor.brandName,
        eventTitle: ev?.title || 'رویداد نمایشگاهی',
        adminPhones,
      }).catch((e) => console.error('SMS notification error on vendor request:', e));
    }).catch(() => {});

    res.status(201).json({ success: true, vendor: newVendor });
  } catch (error) {
    console.error('Error in vendor registration:', error);
    res.status(500).json({ error: 'خطا در ثبت درخواست غرفه' });
  }
};

apiRouter.post('/vendors/register', requireAuth, serialize(handleVendorRegistration));
apiRouter.post('/vendors', requireAuth, serialize(handleVendorRegistration));

async function validAssignment(vendor: VendorRegistration, fields: any) {
  const others = (await db.getVendors(vendor.eventId)).filter(v=>v.id!==vendor.id && v.status!=='rejected');
  const status = fields.status ?? vendor.status;
  const normalizeBooth=(value:string)=>toEnglishDigits(value).normalize('NFKC').trim().toLowerCase();
  const booth = normalizeBooth(fields.assignedBoothNumber ?? vendor.assignedBoothNumber ?? '');
  if (status!=='rejected' && booth && others.some(v=>normalizeBooth(v.assignedBoothNumber || '')===booth && (v.selectedLocation||'')===(fields.selectedLocation??vendor.selectedLocation??''))) return false;
  if (vendor.status==='rejected' && status!=='rejected') {
    const event=await db.getEventById(vendor.eventId);
    if (!event || others.length>=event.maxBooths) return false;
  }
  return true;
}

apiRouter.patch('/vendors/:id', requireAuth, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    let vendor = await db.getVendorById(id);
    if (!vendor) {
      return res.status(404).json({ error: 'غرفه‌دار یافت نشد' });
    }

    const admin = res.locals.user.role === 'admin';
    if (!admin && vendor.userId !== res.locals.user.id) return res.status(403).json({error:'دسترسی غیرمجاز'});
    if (!validateVendorInput(req.body,false)) return error400(res);
    const previousStatus = vendor.status;
    const previousBooth = vendor.assignedBoothNumber;
    const fields = req.body;
    if (fields.isContractSigned === true && !vendor.isContractSigned && vendor.userId !== res.locals.user.id) return res.status(403).json({error:'تأیید قرارداد فقط توسط غرفه‌دار مجاز است'});
    if (!admin && ['status','assignedBoothNumber','adminNotes','selectedLocation','boothType','requestedFacilities'].some(k=>fields[k] !== undefined)) return res.status(403).json({error:'دسترسی غیرمجاز'});
    if (fields.documents?.length && !(await documentsAllowed(fields.documents,vendor.userId))) return error400(res);
    vendor = {...vendor};
    if (admin && !(await validAssignment(vendor, fields))) return res.status(409).json({error:'شماره غرفه تکراری یا ظرفیت تکمیل شده است'});

    if (fields.status) vendor.status = fields.status;
    if (fields.assignedBoothNumber !== undefined) vendor.assignedBoothNumber = fields.assignedBoothNumber.trim();
    if (fields.adminNotes !== undefined) vendor.adminNotes = fields.adminNotes.trim();
    if (fields.brandName !== undefined) vendor.brandName = fields.brandName.trim();
    if (fields.guildGroup !== undefined) vendor.guildGroup = fields.guildGroup.trim();
    if (fields.description !== undefined) vendor.description = fields.description.trim();
    if (fields.email !== undefined) vendor.email = fields.email.trim();
    if (fields.website !== undefined) vendor.website = fields.website.trim();
    if (fields.logoUrl !== undefined) {
      const clean = fields.logoUrl ? fields.logoUrl.trim() : '';
      vendor.logoUrl = clean;
      vendor.hasLogo = Boolean(clean && clean.length > 5);
    }

    if (fields.selectedLocation !== undefined) vendor.selectedLocation = fields.selectedLocation;
    if (fields.boothType !== undefined) vendor.boothType = fields.boothType;
    if (fields.requestedFacilities !== undefined) vendor.requestedFacilities = fields.requestedFacilities;
    if (fields.isContractSigned === true && !vendor.isContractSigned) {
      const event=await db.getEventById(vendor.eventId);
      if (!event || vendor.status==='rejected') return res.status(409).json({error:'این درخواست قابل امضا نیست'});
      if (fields.acceptedContractText !== eventContractText(event)) return res.status(409).json({error:'متن تعهدنامه تغییر کرده است؛ اطلاعات را به‌روز کنید و دوباره تأیید نمایید.'});
      vendor.signedContractText = eventContractText(event);
      vendor.isContractSigned = true;
      vendor.signedAt = new Date().toISOString();
      vendor.signedBy = fields.signedBy.trim();
    }
    if (fields.documents !== undefined) vendor.documents = fields.documents;
    vendor.updatedAt = new Date().toISOString();

    await db.saveVendor(vendor);
    await cache.del('cache:events:all');

    // If status changed, send SMS notification to vendor ONLY
    if ((fields.status && fields.status !== previousStatus) || (vendor.status==='approved' && vendor.assignedBoothNumber!==previousBooth)) {
      db.getEventById(vendor.eventId).then((ev) => {
        notifyVendorStatusChanged({
          vendorPhone: vendor.phone,
          brandName: vendor.brandName,
          eventTitle: ev?.title || 'رویداد نمایشگاهی',
          newStatus: vendor.status,
          assignedBoothNumber: vendor.assignedBoothNumber,
          adminNotes: vendor.adminNotes,
        }).catch((e) => console.error('SMS notification error on status update:', e));
      }).catch(() => {});
    }

    res.json({ success: true, vendor });
  } catch (error) {
    console.error('Error updating vendor:', error);
    res.status(500).json({ error: 'خطا در به‌روزرسانی اطلاعات غرفه' });
  }
}));

apiRouter.post('/vendors/:id/resubmit',requireAuth,serialize(async(req,res)=>{
  const vendor=await db.getVendorById(req.params.id);
  if (!vendor || vendor.userId!==res.locals.user.id) return res.status(404).json({error:'درخواست یافت نشد'});
  if (vendor.status!=='revision_needed') return res.status(409).json({error:'این درخواست در وضعیت اصلاح نیست'});
  const event=await db.getEventById(vendor.eventId);
  if (!event || getEventStatus(event.shamsiStartDate,event.durationDays)==='past') return res.status(409).json({error:'مهلت ارسال اصلاحات پایان یافته است'});
  const updated=await db.saveVendor({...vendor,status:'pending',updatedAt:new Date().toISOString()});
  res.json({success:true,vendor:updated});
}));

apiRouter.patch('/vendors/:id/status', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isRecord(req.body)) return error400(res);
    const { status, assignedBoothNumber, adminNotes } = req.body as any;

    let vendor = await db.getVendorById(id);
    if (!vendor) {
      return res.status(404).json({ error: 'غرفه‌دار یافت نشد' });
    }

    if (!isRecord(req.body) || (status !== undefined && !REGISTRATION_STATUSES.includes(status)) || !optionalText(assignedBoothNumber,100) || !optionalText(adminNotes,10000)) return error400(res);
    if (!(await validAssignment(vendor,req.body))) return res.status(409).json({error:'شماره غرفه تکراری یا ظرفیت تکمیل شده است'});
    const previousStatus = vendor.status;
    const previousBooth = vendor.assignedBoothNumber;
    if (status) vendor.status = status;
    if (assignedBoothNumber !== undefined) vendor.assignedBoothNumber = assignedBoothNumber.trim();
    if (adminNotes !== undefined) vendor.adminNotes = adminNotes.trim();
    vendor.updatedAt = new Date().toISOString();

    await db.saveVendor(vendor);
    await cache.del('cache:events:all');

    // If status changed, send SMS notification to vendor ONLY
    if ((status && status !== previousStatus) || (vendor.status === 'approved' && vendor.assignedBoothNumber !== previousBooth)) {
      db.getEventById(vendor.eventId).then((ev) => {
        notifyVendorStatusChanged({
          vendorPhone: vendor.phone,
          brandName: vendor.brandName,
          eventTitle: ev?.title || 'رویداد نمایشگاهی',
          newStatus: vendor.status,
          assignedBoothNumber: vendor.assignedBoothNumber,
          adminNotes: vendor.adminNotes,
        }).catch((e) => console.error('SMS notification error on status update:', e));
      }).catch(() => {});
    }

    res.json({ success: true, vendor });
  } catch (error) {
    console.error('Error updating vendor status:', error);
    res.status(500).json({ error: 'خطا در به‌روزرسانی وضعیت غرفه‌دار' });
  }
}));

// -------------------------------------------------------------
// 5. Visitor Star Rating & Reviews
// -------------------------------------------------------------
apiRouter.get('/vendors/:id/reviews', async (req: Request, res: Response) => {
  try {
    const vendor = await db.getVendorById(req.params.id);
    if (!vendor || vendor.status !== 'approved') return res.status(404).json({error:'غرفه یافت نشد'});
    const reviews = await db.getReviews(req.params.id);
    res.json(reviews);
  } catch (error) {
    res.status(500).json({ error: 'خطا در دریافت نظرات غرفه' });
  }
});

apiRouter.post('/vendors/:id/review', limitByIp('review',20,60000), serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { stars, comment, reviewerName, eventId } = req.body;

    if (!validInt(stars,1,5) || !optionalText(comment,2000) || !optionalText(reviewerName,100)) return error400(res);
    const vendor = await db.getVendorById(id);
    if (!vendor || vendor.status !== 'approved') return res.status(404).json({error:'غرفه یافت نشد'});
    if (eventId && eventId !== vendor.eventId) return error400(res);
    const numStars = stars;

    const review: VendorReview = {
      id: crypto.randomUUID(),
      vendorRegistrationId: id,
      eventId: vendor.eventId,
      reviewerName: reviewerName?.trim() || 'بازدیدکننده ناشناس',
      stars: numStars,
      comment: comment?.trim() || 'ثبت امتیاز غرفه',
      createdAt: new Date().toISOString(),
    };

    await db.addReview(review);
    const updatedVendor = await db.getVendorById(id);

    res.status(201).json({ success: true, review, vendor: updatedVendor ? publicVendor(updatedVendor) : null });
  } catch (error) {
    console.error('Error submitting vendor review:', error);
    res.status(500).json({ error: 'خطا در ثبت امتیاز غرفه' });
  }
}));

// -------------------------------------------------------------
// 6. Object Storage Upload (MinIO & Fallback)
// -------------------------------------------------------------
const imageTypes = ['image/png','image/jpeg','image/webp'];
const fileTypes = [...imageTypes,'application/pdf'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
function matchesFileSignature(buffer: Buffer, mime: string) {
  switch(mime) {
    case 'image/png': return buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
    case 'image/jpeg': return buffer.length > 3 && buffer[0]===0xff && buffer[1]===0xd8 && buffer[2]===0xff;
    case 'image/webp': return buffer.length>=12 && buffer.toString('ascii',0,4)==='RIFF' && buffer.toString('ascii',8,12)==='WEBP';
    case 'application/pdf': return buffer.toString('ascii',0,5)==='%PDF-';
    default: return false;
  }
}
apiRouter.post('/upload', limitByIp('upload',30,60000), async (req: Request, res: Response) => {
  try {
    const { dataUrl, mimeType, purpose = 'image' } = req.body || {};
    const privateDocument = purpose === 'document';
    if (!['image','document'].includes(purpose) || typeof dataUrl !== 'string' || typeof mimeType !== 'string') return error400(res);
    if (!fileTypes.includes(mimeType) || (!privateDocument && !imageTypes.includes(mimeType))) return error400(res);
    if (privateDocument && !res.locals.user) return res.status(401).json({error:'ورود برای بارگذاری مدارک الزامی است'});
    const prefix = 'data:' + mimeType + ';base64,';
    if (!dataUrl.startsWith(prefix)) return error400(res);
    const base64 = dataUrl.slice(prefix.length);
    const limit = privateDocument ? MAX_DOCUMENT_BYTES : MAX_IMAGE_BYTES;
    if (base64.length > Math.ceil(limit / 3) * 4) return res.status(413).json({error:'حجم فایل بیش از حد مجاز است'});
    if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return error400(res);
    const buffer = Buffer.from(base64,'base64');
    if (buffer.length > limit) return res.status(413).json({error:'حجم فایل بیش از حد مجاز است'});
    if (!matchesFileSignature(buffer,mimeType)) return error400(res);
    const ext = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'}[mimeType];
    const key = crypto.randomUUID() + '.' + ext;
    const url = privateDocument ? storage.uploadPrivate(res.locals.user.id,key,buffer,mimeType) : await storage.upload(key,buffer,mimeType);
    res.status(201).json({success:true,url,filename:key});
  } catch (error) {
    console.error('Error uploading file');
    res.status(500).json({error:'خطا در بارگذاری فایل'});
  }
});

function sendFile(res: Response, file: {buffer:Buffer;mimeType:string}, attachment = false) {
  if (!fileTypes.includes(file.mimeType)) return res.status(404).send('فایل یافت نشد');
  res.setHeader('Content-Type',file.mimeType);
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");
  if (attachment || file.mimeType==='application/pdf') res.setHeader('Content-Disposition','attachment');
  res.send(file.buffer);
}
apiRouter.get('/files/:key', async (req: Request, res: Response) => {
  try {
    // Older local/MinIO proxy uploads may have been attached as private documents.
    const legacyUrl = '/api/files/'+encodeURIComponent(req.params.key);
    const related = /^\d{10,}-/.test(req.params.key) ? (await db.getVendors()).filter(v=>v.documents?.some(d=>d.url===legacyUrl)) : [];
    if (related.length && res.locals.user?.role!=='admin' && !related.some(v=>v.userId===res.locals.user?.id)) {
      return res.status(404).send('فایل یافت نشد');
    }
    const file = await storage.getFile(req.params.key);
    if (!file) return res.status(404).send('فایل یافت نشد');
    sendFile(res, file, related.length>0);
  } catch (error) { res.status(500).send('خطا در دریافت فایل'); }
});
apiRouter.get('/private-files/:owner/:key', requireAuth, (req: Request, res: Response) => {
  try {
    if (res.locals.user.role !== 'admin' && res.locals.user.id !== req.params.owner) return res.status(404).send('فایل یافت نشد');
    const file = storage.getPrivate(req.params.owner,req.params.key);
    if (!file) return res.status(404).send('فایل یافت نشد');
    sendFile(res,file,true);
  } catch { res.status(500).send('خطا در دریافت فایل'); }
});

// -------------------------------------------------------------
// 7. Event Catalog Export Data
// -------------------------------------------------------------
apiRouter.get('/catalog/:eventId', async (req: Request, res: Response) => {
  try {
    const { eventId } = req.params;
    const event = await db.getEventById(eventId);
    if (!event) {
      return res.status(404).json({ error: 'رویداد یافت نشد' });
    }

    const allVendors = await db.getVendors(eventId);
    const approvedVendors = allVendors.filter((v) => v.status === 'approved');

    // Group by guild/subject
    const categoriesMap: { [cat: string]: ReturnType<typeof publicVendor>[] } = Object.create(null);
    approvedVendors.forEach((v) => {
      if (!categoriesMap[v.guildGroup]) categoriesMap[v.guildGroup] = [];
      categoriesMap[v.guildGroup].push(publicVendor(v));
    });

    res.json({
      event,
      totalVendors: approvedVendors.length,
      sponsors: (await db.getSponsors(eventId,true)).map(publicSponsor),
      categories: categoriesMap,
      vendors: approvedVendors.map(publicVendor),
    });
  } catch (error) {
    res.status(500).json({ error: 'خطا در تهیه داده‌های کاتالوگ رویداد' });
  }
});

// -------------------------------------------------------------
// 8. Sponsors & Sponsorship Requests
// -------------------------------------------------------------
apiRouter.get('/sponsors', async (req: Request, res: Response) => {
  try {
    const { eventId, onlyApproved } = req.query;
    const sponsors = await db.getSponsors(
      eventId as string | undefined,
      onlyApproved === 'true'
    );
    res.json(res.locals.user?.role === 'admin' ? sponsors : sponsors.filter(s=>s.status === 'approved').map(publicSponsor));
  } catch (error) {
    res.status(500).json({ error: 'خطا در دریافت لیست اسپانسرها' });
  }
});

apiRouter.post('/sponsors', limitByIp('sponsor',10,60000), serialize(async (req: Request, res: Response) => {
  try {
    if (!isRecord(req.body)) return error400(res);
    if (typeof req.body?.website === 'string' && req.body.website.trim() && !/^[a-z][a-z0-9+.-]*:/i.test(req.body.website.trim()) && !req.body.website.startsWith('/')) req.body.website = 'https://' + req.body.website.trim();
    const {
      eventId,
      companyName,
      brandName,
      contactPerson,
      phone,
      email,
      website,
      logoUrl,
      tier = 'silver',
      budgetProposal,
      message,
    } = req.body as any;

    if (!textField(brandName,255,true) || !textField(contactPerson,255,true) || !normalizePhone(phone) || !optionalText(companyName,255) || !optionalText(email,100) || !optionalEmail(email) || (!optionalText(website,255) || !optionalUrl(website) || (website?.trim() && !/^https?:\/\//i.test(website.trim()))) || !optionalUrl(logoUrl) || !SPONSOR_TIERS.includes(tier) || !optionalText(budgetProposal,10000) || !optionalText(message,10000)) {
      return res.status(400).json({ error: 'نام برند، شخص رابط و شماره تماس الزامی است' });
    }

    let eventTitle = '';
    if (eventId) {
      if (!textField(eventId,64,true)) return error400(res);
      const event = await db.getEventById(eventId);
      if (!event) return res.status(404).json({error:'رویداد یافت نشد'});
      eventTitle = event.title;
    }

    const newSponsor: SponsorItem = {
      id: crypto.randomUUID(),
      eventId: eventId || '',
      eventTitle,
      companyName: (companyName || brandName).trim(),
      brandName: brandName.trim(),
      contactPerson: contactPerson.trim(),
      phone: normalizePhone(phone)!,
      email: (email || '').trim(),
      website: (website || '').trim(),
      logoUrl: (logoUrl || '').trim(),
      tier,
      budgetProposal: (budgetProposal || '').trim(),
      message: (message || '').trim(),
      status: 'pending', // Starts pending admin review
      createdAt: new Date().toISOString(),
    };

    await db.saveSponsor(newSponsor);
    res.status(201).json({ success: true, sponsor: newSponsor });
  } catch (error) {
    console.error('Error in sponsor registration:', error);
    res.status(500).json({ error: 'خطا در ثبت درخواست اسپانسری' });
  }
}));

apiRouter.patch('/sponsors/:id/status', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status, adminNotes } = req.body;
    if (!SPONSOR_STATUSES.includes(status) || !optionalText(adminNotes,10000)) {
      return error400(res);
    }

    const updated = await db.updateSponsorStatus(id, status as SponsorStatus, adminNotes);
    if (!updated) {
      return res.status(404).json({ error: 'اسپانسر یافت نشد' });
    }
    res.json({ success: true, sponsor: updated });
  } catch (error) {
    res.status(500).json({ error: 'خطا در تغییر وضعیت اسپانسر' });
  }
}));

apiRouter.delete('/sponsors/:id', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!(await db.deleteSponsor(id))) return res.status(404).json({error:'اسپانسر یافت نشد'});
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'خطا در حذف اسپانسر' });
  }
}));

// -------------------------------------------------------------
// Admin Users Management (Dynamic SMS recipients from Database)
// -------------------------------------------------------------
apiRouter.get('/admins', requireAdmin, async (req: Request, res: Response) => {
  try {
    const admins = await db.getAdminUsers();
    res.json(admins);
  } catch (error) {
    console.error('Error getting admin users:', error);
    res.status(500).json({ error: 'خطا در دریافت لیست مدیران سامانه' });
  }
});

apiRouter.post('/admins', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { phone, fullName } = req.body;
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone || !optionalText(fullName,255)) {
      return res.status(400).json({ error: 'شماره موبایل ۱۱ رقمی معتبر وارد نمایید (مانند ۰۹۱۲۳۴۵۶۷۸۹)' });
    }

    let user = await db.getUserByPhone(cleanPhone);
    if (user) {
      user.role = 'admin';
      if (fullName?.trim()) user.fullName = fullName.trim();
      await db.saveUser(user);
    } else {
      user = {
        id: crypto.randomUUID(),
        phone: cleanPhone,
        fullName: fullName?.trim() || 'مدیر سامانه',
        role: 'admin',
        createdAt: new Date().toISOString(),
      };
      await db.saveUser(user);
    }

    res.json({
      success: true,
      user,
      message: 'مدیر جدید با موفقیت در پایگاه‌داده ذخیره شد و پیامک‌های اطلاع‌رسانی غرفه‌ها برای این شماره ارسال خواهد شد.',
    });
  } catch (error) {
    console.error('Error adding admin user:', error);
    res.status(500).json({ error: 'خطا در ثبت مدیر جدید' });
  }
}));

apiRouter.delete('/admins/:id', requireAdmin, serialize(async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const adminUsers = await db.getAdminUsers();
    if (adminUsers.length <= 1) {
      return res.status(400).json({ error: 'حداقل یک مدیر در سامانه باید باقی بماند و نمی‌توان همه مدیران را حذف نمود.' });
    }

    const target = adminUsers.find(u=>u.id===id);
    if (!target) return res.status(404).json({error:'مدیر یافت نشد'});
    if (target.id===res.locals.user.id) return res.status(400).json({error:'حذف دسترسی حساب جاری مجاز نیست'});
    await db.saveUser({...target,role:'vendor'});
    res.json({ success: true, message: 'مدیر مورد نظر با موفقیت حذف گردید.' });
  } catch (error) {
    console.error('Error deleting admin user:', error);
    res.status(500).json({ error: 'خطا در حذف مدیر' });
  }
}));
