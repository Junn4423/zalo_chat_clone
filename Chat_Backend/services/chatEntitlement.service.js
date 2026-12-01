export const CHAT_ACCESS_DENIED_MESSAGE = 'Bạn chưa có quyền sử dụng dịch vụ chat';

export function normalizeChatApiDomain(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${pathname}`;
  } catch {
    return '';
  }
}

export function expectedChatApiDomain() {
  return normalizeChatApiDomain(
    process.env.CHAT_PUBLIC_API_BASE_URL || 'https://login.sof.com.vn/mobilechat-api',
  );
}

export function hasChatEntitlement(value) {
  const expected = expectedChatApiDomain();
  return Boolean(expected && normalizeChatApiDomain(value) === expected);
}
