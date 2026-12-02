import React from 'react';
import {createRoot} from 'react-dom/client';
import DesktopApp from './DesktopApp';
import './desktop.css';
import BubbleWindow from './BubbleWindow';
import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';

const isBubbleUrl = new URLSearchParams(window.location.search).get('sofchatWindow') === 'bubble';
let isNativeBubbleWindow = false;
try { isNativeBubbleWindow = isTauri() && getCurrentWindow().label === 'chat-bubble'; } catch { /* The query flag keeps the bubble usable if current-window metadata is unavailable. */ }
const isBubbleWindow = isBubbleUrl || isNativeBubbleWindow;
if (isBubbleWindow) document.body.classList.add('dc-bubble-active');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isBubbleWindow ? <BubbleWindow/> : <DesktopApp/>}</React.StrictMode>,
);
