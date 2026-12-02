import React from 'react';
import {View} from 'react-native-web';

export const SafeAreaProvider = ({children}: React.PropsWithChildren) => <>{children}</>;
export const SafeAreaView = View;
export const useSafeAreaInsets = () => ({top: 0, right: 0, bottom: 0, left: 0});
export const initialWindowMetrics = {insets: {top: 0, right: 0, bottom: 0, left: 0}, frame: {x: 0, y: 0, width: window.innerWidth, height: window.innerHeight}};
