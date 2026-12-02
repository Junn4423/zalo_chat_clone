import {createContext, useContext, useEffect} from 'react';

export type DesktopNavigation = {
  navigate: (name: string, params?: Record<string, any>) => void;
  goBack: () => void;
  setParams: (params: Record<string, any>) => void;
  canGoBack: () => boolean;
  addListener: (_event: string, _listener: () => void) => {remove: () => void};
};

export const NavigationContext = createContext<DesktopNavigation | null>(null);
export const NavigationProvider = NavigationContext.Provider;

const noopNavigation: DesktopNavigation = {
  navigate: () => undefined,
  goBack: () => undefined,
  setParams: () => undefined,
  canGoBack: () => false,
  addListener: () => ({remove: () => undefined}),
};

export function useNavigation<T = DesktopNavigation>() {
  return (useContext(NavigationContext) || noopNavigation) as T;
}

export function useRoute() { return {params: {}}; }
export function useIsFocused() { return true; }
export function useFocusEffect(callback: () => void | (() => void)) {
  useEffect(callback, [callback]);
}
