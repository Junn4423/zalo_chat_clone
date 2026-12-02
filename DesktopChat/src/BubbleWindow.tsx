import React, {useEffect, useState} from 'react';
import {emit, listen} from '@tauri-apps/api/event';
import {invoke} from '@tauri-apps/api/core';
import {MessageCircle, X} from 'lucide-react';
import './bubble.css';

type BubblePayload = {roomId: string; title: string; preview: string; chatType: string};

export default function BubbleWindow() {
  const [message, setMessage] = useState<BubblePayload | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        unlisten = await listen<BubblePayload>('sofchat:bubble-update', event => {
          setLoadError('');
          setMessage(event.payload);
        });
        if (cancelled) { unlisten(); return; }
        const initial = await invoke<BubblePayload | null>('get_chat_bubble');
        if (cancelled) return;
        if (initial?.roomId) {
          setMessage(initial);
          setLoadError('');
        } else {
          setLoadError('Chưa nhận được dữ liệu hội thoại. Hãy bật lại bong bóng từ danh sách chat.');
        }
      } catch (error: any) {
        if (!cancelled) setLoadError(error?.message || 'Không tải được nội dung bong bóng chat.');
      }
    })();
    return () => { cancelled = true; unlisten?.(); };
  }, []);

  const close = () => { void invoke('dismiss_chat_bubble'); };
  const openChat = async () => {
    if (!message?.roomId) return;
    await invoke('show_main_window');
    await emit('sofchat:open-chat', message);
    await invoke('dismiss_chat_bubble');
  };

  if (!message) return <section className="dc-bubble-card">
    <header className="dc-bubble-header" data-tauri-drag-region>
      <div className="dc-bubble-mark"><MessageCircle size={16}/></div>
      <strong data-tauri-drag-region>SOF CHAT</strong>
      <button className="dc-bubble-close" type="button" onClick={close} aria-label="Ẩn bong bóng chat"><X size={16}/></button>
    </header>
    <div className="dc-bubble-empty">{loadError || 'Đang tải cuộc trò chuyện…'}</div>
  </section>;
  return <section className="dc-bubble-card">
    <header className="dc-bubble-header" data-tauri-drag-region>
      <div className="dc-bubble-mark"><MessageCircle size={16}/></div>
      <strong data-tauri-drag-region>SOF CHAT</strong>
      <button className="dc-bubble-close" type="button" onClick={close} aria-label="Ẩn bong bóng chat"><X size={16}/></button>
    </header>
    <button className="dc-bubble-message" type="button" onClick={() => void openChat()}>
      <strong>{message.title || 'Cuộc trò chuyện'}</strong>
      <span>{message.preview || 'Tin nhắn mới'}</span>
      <small>{message.chatType === 'group' ? 'Nhóm chat' : 'Mở cuộc trò chuyện'}</small>
    </button>
  </section>;
}
