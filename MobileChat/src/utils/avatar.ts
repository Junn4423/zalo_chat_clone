import constants from '../contents/Api_URL';

export const resolveAvatarUri = (value?: string | null): string | undefined => {
  const avatar = String(value || '').trim();
  if (!avatar) return undefined;
  if (/^(https?:|data:image\/|file:|content:)/i.test(avatar)) return avatar;
  if (/^(\/)?uploads\//i.test(avatar)) {
    return `${constants.API_URLS.LAY_ANH}${avatar.replace(/^\/+/, '').replace(/^uploads\//i, '')}`;
  }
  return `data:image/png;base64,${avatar.replace(/^data:image\/[^;]+;base64,/i, '')}`;
};

export const initialsFor = (name?: string) => {
  const words = String(name || '').trim().replace(/[_-]+/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toLocaleUpperCase();
};

export const avatarColorFor = (key?: string) => {
  const palette = ['#dceafe', '#e6e1ff', '#d9f2ea', '#ffeadc', '#fce1ec', '#e1edf1'];
  const hash = Array.from(String(key || '?')).reduce((total, char) => total + char.charCodeAt(0), 0);
  return palette[hash % palette.length];
};
