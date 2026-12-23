import { json } from './http.mjs';

function validAvatarPhoto(value) {
  if (value==='' || value===undefined) return true;
  if (typeof value!=='string' || value.length>220000) return false;
  const image=/^data:image\/(webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!image || image[2].length%4!==0) return false;
  const signature=atob(image[2].slice(0,16));
  return image[1]==='webp' ? signature.startsWith('RIFF') && signature.slice(8,12)==='WEBP'
    : signature.startsWith('\xff\xd8\xff');
}

const overviewIds=['tasks','inbox','finance','projects','ideas'];
function validLayout(items) {
  return Array.isArray(items) && items.length<=overviewIds.length &&
    items.every(item=>item && Object.keys(item).length===3 && overviewIds.includes(item.id) &&
      [0,4,6,8,10,12].includes(item.width) && [0,180,240,300,360,420,480].includes(item.height)) &&
    new Set(items.map(item=>item.id)).size===items.length;
}

export async function personalProfile(request, db, userId, github) {
  if (request.method === 'GET') {
    const row = await db.prepare('SELECT revision, payload FROM personal_profiles WHERE user_id = ?').bind(userId).first();
    const profile=row ? JSON.parse(row.payload) : github ? {name:github.name,avatar:'github'} : null;
    return json({revision:row?.revision ?? 0,profile,github});
  }

  const body = await request.text();
  if (body.length > 230000) return json({ message: 'Данные профиля слишком длинные.' }, 413);
  let input;
  try { input = JSON.parse(body); } catch { return json({ message: 'Неверный формат профиля.' }, 400); }
  const { revision, profile } = input ?? {};
  if (!Number.isSafeInteger(revision) || revision < 0 || !profile ||
      (profile.language!==undefined && !['ru','en'].includes(profile.language)) ||
      ![['name',60],['role',80],['bio',280]].every(([key,max])=>typeof profile[key]==='string' && profile[key].length<=max) ||
      !['violet','mint','amber','rose'].includes(profile.accent) ||
      typeof profile.startPage!=='string' || !/^(?:[a-z][a-z0-9-]{0,47})?$/.test(profile.startPage) ||
      typeof profile.reduceMotion!=='boolean' || typeof profile.searchShortcut!=='boolean' ||
      !['avatar','cover','theme'].every(key=>profile[key]===undefined || typeof profile[key]==='string' && /^[a-z][a-z0-9-]{0,31}$/.test(profile[key])) ||
      !['avatarColor','coverColor'].every(key=>profile[key]===undefined || typeof profile[key]==='string' && /^#[0-9a-f]{6}$/i.test(profile[key])) ||
      !validAvatarPhoto(profile.avatarPhoto) || (profile.avatar==='photo' && !profile.avatarPhoto) ||
      (profile.hiddenOverview!==undefined && (!Array.isArray(profile.hiddenOverview) || profile.hiddenOverview.length>5 ||
        !profile.hiddenOverview.every(id=>['tasks','inbox','finance','projects','ideas'].includes(id)))) ||
      (profile.overviewLayout!==undefined && !validLayout(profile.overviewLayout)) ||
      (profile.widgets!==undefined && (!Array.isArray(profile.widgets) || profile.widgets.length>8 ||
        new Set(profile.widgets).size!==profile.widgets.length || !profile.widgets.every(id=>typeof id==='string' && /^[a-z][a-z0-9-]{0,31}$/.test(id))))) {
    return json({ message: 'Проверь поля и настройки профиля.' }, 400);
  }
  const {language,name,role,bio,accent,startPage,reduceMotion,searchShortcut,widgets,hiddenOverview,overviewLayout,avatar,avatarPhoto,avatarColor,cover,coverColor,theme} = profile;
  const saved = {language,name:name.trim(),role:role.trim(),bio:bio.trim(),accent,startPage,reduceMotion,searchShortcut,widgets,hiddenOverview,overviewLayout,avatar,avatarPhoto,avatarColor,cover,coverColor,theme};
  const payload = JSON.stringify(saved);
  const result = revision === 0
    ? await db.prepare('INSERT OR IGNORE INTO personal_profiles VALUES (?, 1, ?)').bind(userId,payload).run()
    : await db.prepare('UPDATE personal_profiles SET revision = revision + 1, payload = json_patch(payload, ?) WHERE user_id = ? AND revision = ?').bind(payload,userId,revision).run();
  if (!result.meta.changes) return json({ message: 'Профиль обновили в другой вкладке. Перезагрузи страницу и повтори сохранение.' }, 409);
  return json({ revision: revision + 1, profile:saved });
}
