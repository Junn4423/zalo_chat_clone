import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';

const here = import.meta.dirname;
const shim = (name: string) => resolve(here, 'src/shims', name);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {find: /^react-native$/, replacement: shim('react-native.tsx')},
      {find: /^react-native-mmkv$/, replacement: shim('mmkv.ts')},
      {find: /^@react-native-async-storage\/async-storage$/, replacement: shim('asyncStorage.ts')},
      {find: /^react-native-webrtc$/, replacement: shim('webrtc.tsx')},
      {find: /^react-native-fs$/, replacement: shim('rnfs.ts')},
      {find: /^@react-native-documents\/picker$/, replacement: shim('documentPicker.ts')},
      {find: /^react-native-image-picker$/, replacement: shim('imagePicker.ts')},
      {find: /^react-native-camera-kit$/, replacement: shim('cameraKit.tsx')},
      {find: /^react-native-permissions$/, replacement: shim('permissions.ts')},
      {find: /^react-native-sound$/, replacement: shim('sound.ts')},
      {find: /^react-native-video$/, replacement: shim('video.tsx')},
      {find: /^react-native-push-notification$/, replacement: shim('pushNotifications.ts')},
      {find: /^react-native-image-viewing$/, replacement: shim('imageViewing.tsx')},
      {find: /^react-native-vector-icons\/FontAwesome$/, replacement: shim('FontAwesome.tsx')},
      {find: /^react-native-safe-area-context$/, replacement: shim('safeArea.tsx')},
      {find: /^@react-navigation\/native$/, replacement: shim('navigation.ts')},
    ],
    dedupe: ['react', 'react-dom', 'react-native-web'],
  },
  optimizeDeps: {include: ['react', 'react-dom', 'react-native-web', 'axios', 'socket.io-client', 'zustand']},
  server: {host: '127.0.0.1', port: 5178, strictPort: true},
  build: {target: 'es2022', outDir: 'dist', sourcemap: false},
});
