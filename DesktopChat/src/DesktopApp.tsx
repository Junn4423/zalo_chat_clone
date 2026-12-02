import React, {Suspense, lazy, useEffect, useMemo, useState} from 'react';
import {NativeModules} from 'react-native';
import {CallProvider, useStartCall} from './mobile/calls/CallProvider';
import LoginScreen from './mobile/auth/screens/LoginScreen';
const ChatListScreen = lazy(() => import('./mobile/screens/ChatScreens/ChatListScreen'));
const ChatDetailScreen = lazy(() => import('./mobile/screens/ChatScreens/ChatDetailScreen'));
const ChatInfoScreen = lazy(() => import('./mobile/screens/ChatScreens/ChatInfoScreen'));
const SearchMessagesScreen = lazy(() => import('./mobile/screens/ChatScreens/SearchMessagesScreen'));
const SharedItemsScreen = lazy(() => import('./mobile/screens/ChatScreens/SharedItemsScreen'));
const ChatExportScreen = lazy(() => import('./mobile/screens/ChatScreens/ChatExportScreen'));
const HiddenChatsScreen = lazy(() => import('./mobile/screens/ChatScreens/HiddenChatsScreen'));
const TaoNhom = lazy(() => import('./mobile/screens/ChatScreens/Modals/TaoNhom'));
const DirectoryScreen = lazy(() => import('./mobile/screens/Directory/DirectoryScreen'));
const CallsScreen = lazy(() => import('./mobile/screens/Calls/CallsScreen'));
const UserScreen = lazy(() => import('./mobile/screens/User/UserScreen'));
import {useAuthStore} from './mobile/auth/store/login.store';
import {useUnreadStore} from './mobile/store/unreadStore';
import {getToken} from './mobile/auth/utils/storage';
import {connectSocket} from './mobile/utils/socket';
import {listen} from '@tauri-apps/api/event';
import {warmLocalFiles} from './shims/rnfs';
import {NavigationProvider, type DesktopNavigation} from './shims/navigation';
import {MessageCircle, Users, Phone, UserRound, Search, PanelRight, Video, Plus, ChevronLeft, X} from 'lucide-react';
import logo from './mobile/assets/logo.png';
import {avatarColorFor, initialsFor, resolveAvatarUri} from './mobile/utils/avatar';
import DeviceSyncManager from './mobile/components/DeviceSyncManager';

type Section = 'messages' | 'contacts' | 'calls' | 'profile';
type Surface = 'chat' | 'info' | 'search' | 'shared' | 'export' | 'hidden';
type ChatRoute = {chatId: string; chatName?: string; chatType?: string; [key: string]: any};

function ScreenLoading() { return <div className="dc-boot"><div className="dc-spinner"/><span>Đang mở…</span></div>; }

function DesktopAvatar({value, name, className}: {value?: string; name?: string; className: string}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const uri = value ? resolveAvatarUri(value) : undefined;
  useEffect(() => { setFailed(false); setLoaded(false); }, [value]);
  return <div className={className} style={{backgroundColor: avatarColorFor(value || name)}}>
    {initialsFor(name || value)}
    {uri && !failed && <img className="dc-avatar-image" src={uri} alt="" style={{opacity: loaded ? 1 : 0}} onLoad={() => setLoaded(true)} onError={() => setFailed(true)}/>}
  </div>;
}

function DesktopWorkspace({onLogout}: {onLogout: () => void}) {
  const auth = useAuthStore(state => state.auth);
  const startCall = useStartCall();
  const [section, setSection] = useState<Section>('messages');
  const [surface, setSurface] = useState<Surface>('chat');
  const [chat, setChat] = useState<ChatRoute | null>(null);
  const [panelRoute, setPanelRoute] = useState<Record<string, any>>({});
  const [directoryRoute, setDirectoryRoute] = useState<Record<string, any>>({});
  const [createGroupVisible, setCreateGroupVisible] = useState(false);

  const navigation = useMemo(() => ({
    navigate(name: string, params?: Record<string, any>) {
      if (name === 'ChatDetail') { setCreateGroupVisible(false); setSection('messages'); setChat(params as ChatRoute); setSurface('chat'); return; }
      if (name === 'ChatList') {
        if (params?.screen === 'ChatDetail' && params.params) { setCreateGroupVisible(false); setSection('messages'); setChat(params.params as ChatRoute); setSurface('chat'); return; }
        if (params?.screen === 'HiddenChats') { setSection('messages'); setPanelRoute(params); setSurface('hidden'); return; }
        setSection('messages'); setSurface('chat'); return;
      }
      if (name === 'Directory') { setSection('contacts'); setDirectoryRoute(params || {}); return; }
      if (name === 'Calls') { setSection('calls'); return; }
      if (name === 'User') { setSection('profile'); return; }
      if (name === 'TaoNhom') { setCreateGroupVisible(true); return; }
      if (['ChatInfo', 'SearchMessages', 'SharedItems', 'ChatExport', 'HiddenChats'].includes(name)) {
        setPanelRoute(params || {});
        setSurface(({ChatInfo: 'info', SearchMessages: 'search', SharedItems: 'shared', ChatExport: 'export', HiddenChats: 'hidden'} as Record<string, Surface>)[name]);
      }
    },
    goBack() {
      if (createGroupVisible) { setCreateGroupVisible(false); return; }
      if (surface !== 'chat') { setSurface('chat'); return; }
      setChat(null);
    },
    setParams(params: Record<string, any>) { setChat(current => current ? {...current, ...params} : current); },
    canGoBack() { return Boolean(chat || surface !== 'chat' || createGroupVisible); },
    addListener() { return {remove() {}}; },
  }) as DesktopNavigation, [chat, createGroupVisible, surface]);

  const setSectionAndReset = (next: Section) => { setSection(next); setSurface('chat'); if (next !== 'messages') setCreateGroupVisible(false); };
  const displayName = chat?.chatName || (chat?.chatType === 'group' ? 'Nhóm chat' : 'Cuộc trò chuyện');
  const route = {key: `desktop-${chat?.chatId || 'empty'}`, name: 'ChatDetail', params: chat || {}};

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<ChatRoute & {roomId?: string; title?: string; chatType?: string}>('sofchat:open-chat', event => {
      const roomId = String(event.payload.roomId || event.payload.chatId || '');
      if (!roomId) return;
      setSection('messages');
      setSurface('chat');
      setCreateGroupVisible(false);
      setChat({
        chatId: roomId,
        chatName: event.payload.title || event.payload.chatName || 'Cuộc trò chuyện',
        chatType: event.payload.chatType || 'individual',
      });
    }).then(listener => { unlisten = listener; });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSection('messages');
        setSurface('chat');
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[placeholder="Tìm đồng nghiệp, tin nhắn..."]')?.focus());
      } else if (event.key === 'Escape' && !event.defaultPrevented) {
        if (createGroupVisible) setCreateGroupVisible(false);
        else if (surface !== 'chat') setSurface('chat');
        else if (chat) setChat(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chat, createGroupVisible, surface]);

  return <NavigationProvider value={navigation}><><DeviceSyncManager/><div className="dc-shell">
    <aside className="dc-rail" aria-label="Điều hướng chính">
      <div className="dc-brand" aria-label="SOF CHAT"><img src={logo} alt="SOF"/></div>
      <button className={`dc-rail-button ${section === 'messages' ? 'is-active' : ''}`} onClick={() => setSectionAndReset('messages')} title="Tin nhắn"><MessageCircle size={21}/><span>Tin nhắn</span></button>
      <button className={`dc-rail-button ${section === 'contacts' ? 'is-active' : ''}`} onClick={() => setSectionAndReset('contacts')} title="Danh bạ"><Users size={21}/><span>Danh bạ</span></button>
      <button className={`dc-rail-button ${section === 'calls' ? 'is-active' : ''}`} onClick={() => setSectionAndReset('calls')} title="Cuộc gọi"><Phone size={21}/><span>Cuộc gọi</span></button>
      <div className="dc-rail-spacer"/>
      <button className={`dc-rail-button ${section === 'profile' ? 'is-active' : ''}`} onClick={() => setSectionAndReset('profile')} title="Cá nhân"><UserRound size={21}/><span>Cá nhân</span></button>
      <button className="dc-account" title={auth?.user?.username || 'Tài khoản'} onClick={() => setSectionAndReset('profile')}>
        <DesktopAvatar className="dc-account-avatar" value={auth?.user?.avatar} name={auth?.user?.name || auth?.user?.username}/>
        <span className="dc-online-dot"/>
      </button>
    </aside>

    <section className={`dc-list-pane ${section !== 'messages' && section !== 'contacts' ? 'dc-list-pane-muted' : ''}`}>
      <div style={{display: section === 'messages' ? 'flex' : 'none', flex: 1, minHeight: 0}}>
        <Suspense fallback={<ScreenLoading/>}><ChatListScreen navigation={navigation}/></Suspense>
      </div>
      {section === 'contacts' && <Suspense fallback={<ScreenLoading/>}><DirectoryScreen route={{params: directoryRoute}}/></Suspense>}
      {(section === 'calls' || section === 'profile') && <div className="dc-list-empty">
        <div className="dc-list-empty-icon">{section === 'calls' ? <Phone size={20}/> : <UserRound size={20}/>}</div>
        <strong>{section === 'calls' ? 'Cuộc gọi' : 'Tài khoản'}</strong>
        <span>{section === 'calls' ? 'Lịch sử và cuộc gọi gần đây' : (auth?.user?.name || auth?.user?.username || '')}</span>
      </div>}
    </section>

    <main className="dc-main-pane">
      {section === 'messages' && chat && (surface === 'chat' || surface === 'info') && <>
        <header className="dc-chat-header">
          <button className="dc-back-mobile" onClick={() => setChat(null)} aria-label="Quay lại"><ChevronLeft size={20}/></button>
          <DesktopAvatar className="dc-chat-avatar" value={chat.chatAvatar} name={displayName}/>
          <div className="dc-chat-title"><strong>{displayName}</strong><span>{chat.chatType === 'group' ? 'Nhóm trò chuyện' : 'Cuộc trò chuyện riêng tư'}</span></div>
          <div className="dc-chat-actions">
            <button title="Tìm tin nhắn" onClick={() => navigation.navigate('SearchMessages', {chatId: chat.chatId, chatName: displayName})}><Search size={19}/></button>
            <button title="Gọi thoại" onClick={() => startCall(chat.chatId, displayName, false, chat.chatType || 'individual')}><Phone size={19}/></button>
            <button title="Gọi video" onClick={() => startCall(chat.chatId, displayName, true, chat.chatType || 'individual')}><Video size={20}/></button>
            <button title="Thông tin hội thoại" className={surface === 'info' ? 'is-active' : ''} onClick={() => navigation.navigate('ChatInfo', {chatId: chat.chatId, chatName: displayName, chatType: chat.chatType})}><PanelRight size={19}/></button>
          </div>
        </header>
        <div className="dc-chat-body"><div key={chat.chatId} style={{height: '100%'}}><Suspense fallback={<ScreenLoading/>}><ChatDetailScreen route={route} navigation={navigation}/></Suspense></div></div>
      </>}
      {section === 'messages' && !chat && <div className="dc-welcome">
        <div className="dc-welcome-mark"><MessageCircle size={36}/></div>
        <h1>SOF CHAT</h1><p>Chọn một cuộc trò chuyện để bắt đầu nhắn tin.</p>
        <div className="dc-welcome-shortcuts"><span><kbd>Ctrl</kbd> + <kbd>K</kbd> tìm cuộc trò chuyện</span><span>Gửi file và ảnh trực tiếp từ máy tính</span></div>
      </div>}
      {section === 'messages' && surface === 'search' && chat && <div className="dc-subpage"><Suspense fallback={<ScreenLoading/>}><SearchMessagesScreen route={{params: {chatId: chat.chatId, chatName: displayName, ...panelRoute}}} navigation={navigation}/></Suspense></div>}
      {section === 'messages' && surface === 'shared' && chat && <div className="dc-subpage"><Suspense fallback={<ScreenLoading/>}><SharedItemsScreen route={{params: {chatId: chat.chatId, chatName: displayName, ...panelRoute}}} navigation={navigation}/></Suspense></div>}
      {section === 'messages' && surface === 'export' && chat && <div className="dc-subpage"><Suspense fallback={<ScreenLoading/>}><ChatExportScreen route={{params: {chatId: chat.chatId, chatName: displayName, ...panelRoute}}} navigation={navigation}/></Suspense></div>}
      {section === 'messages' && surface === 'hidden' && <div className="dc-subpage"><Suspense fallback={<ScreenLoading/>}><HiddenChatsScreen navigation={navigation} route={{params: panelRoute}}/></Suspense></div>}
      {section === 'contacts' && <div className="dc-main-feature"><Suspense fallback={<ScreenLoading/>}><DirectoryScreen route={directoryRoute}/></Suspense></div>}
      {section === 'calls' && <div className="dc-main-feature"><Suspense fallback={<ScreenLoading/>}><CallsScreen/></Suspense></div>}
      {section === 'profile' && <div className="dc-main-feature"><Suspense fallback={<ScreenLoading/>}><UserScreen onLogout={onLogout}/></Suspense></div>}
    </main>

    {section === 'messages' && surface === 'info' && chat && <aside className="dc-info-pane">
      <div className="dc-info-title"><strong>Thông tin hội thoại</strong><button onClick={() => setSurface('chat')} aria-label="Đóng"><X size={18}/></button></div>
      <ChatInfoScreen route={{params: {chatId: chat.chatId, chatName: displayName, chatType: chat.chatType, ...panelRoute}}} navigation={navigation}/>
    </aside>}

    {createGroupVisible && <div className="dc-modal-scrim" onMouseDown={event => {if (event.target === event.currentTarget) setCreateGroupVisible(false);}}>
      <div className="dc-group-modal"><Suspense fallback={<ScreenLoading/>}><TaoNhom navigation={navigation}/></Suspense></div>
    </div>}
  </div></></NavigationProvider>;
}

export default function DesktopApp() {
  const auth = useAuthStore(state => state.auth);
  const totalUnread = useUnreadStore(state => state.getTotalUnreadCount());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([warmLocalFiles().catch(() => undefined), getToken().catch(() => null)]).then(([, token]) => {
      const current = useAuthStore.getState().auth;
      if (current?.token && token === current.token) connectSocket(current.user.username, current.token);
      else if (current?.token || token) useAuthStore.getState().logout();
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!auth?.token) NativeModules.MobileChatBubble?.dismissAllBubbles?.();
  }, [auth?.token]);
  useEffect(() => {
    NativeModules.MobileChatUnreadBadge?.setUnreadCount?.(totalUnread);
  }, [totalUnread]);
  useEffect(() => () => NativeModules.MobileChatUnreadBadge?.setUnreadCount?.(0), []);
  const logout = () => useAuthStore.getState().logout();
  if (!ready) return <div className="dc-boot"><div className="dc-spinner"/><span>Đang mở SOF CHAT…</span></div>;
  return <CallProvider>
    {auth?.token ? <DesktopWorkspace onLogout={logout}/> : <div className="dc-login"><div className="dc-login-art"><img className="dc-login-logo" src={logo} alt="SOF Since 2011"/><div className="dc-brand-large">SOF<span> CHAT</span></div><h1>Kết nối công việc,<br/>liền mạch trên mọi thiết bị.</h1><p>Trò chuyện, gọi điện và chia sẻ tài liệu trong không gian làm việc của bạn.</p></div><div className="dc-login-form"><LoginScreen onLogin={() => undefined}/></div></div>}
  </CallProvider>;
}
