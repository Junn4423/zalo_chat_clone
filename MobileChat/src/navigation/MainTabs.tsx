import React, {useEffect} from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MainTabsParamList } from '../types/navigation';
import Icon from 'react-native-vector-icons/FontAwesome';
import UserScreen from '../screens/User/UserScreen';
import ChatStack from './ChatStack';
import {CallProvider} from '../calls/CallProvider';
import DirectoryScreen from '../screens/Directory/DirectoryScreen';
import CallsScreen from '../screens/Calls/CallsScreen';
import {getFocusedRouteNameFromRoute} from '@react-navigation/native';
import {NativeModules, StyleSheet, useWindowDimensions} from 'react-native';
import {useUnreadStore} from '../store/unreadStore';
import DeviceSyncManager from '../components/DeviceSyncManager';

type MainTabsProps = {
  onLogout: () => void;
};

const Tab = createBottomTabNavigator<MainTabsParamList>();

export default function MainTabs({ onLogout }: MainTabsProps) {
  const {width} = useWindowDimensions();
  const isTabletLayout = width >= 900;
  const totalUnread = useUnreadStore(state => state.getTotalUnreadCount());
  useEffect(() => {
    NativeModules.MobileChatUnreadBadge?.setUnreadCount?.(totalUnread);
  }, [totalUnread]);
  useEffect(() => () => NativeModules.MobileChatUnreadBadge?.setUnreadCount?.(0), []);
  const tabBarStyle = isTabletLayout
    ? {
        width: 96,
        backgroundColor: '#fff',
        borderRightColor: '#edf0f3',
        borderRightWidth: StyleSheet.hairlineWidth,
      }
    : {backgroundColor: '#fff', borderTopColor: '#edf0f3'};

  return (
    <CallProvider><DeviceSyncManager /><Tab.Navigator screenOptions={{
      tabBarActiveTintColor: '#1683ed',
      tabBarInactiveTintColor: '#8a939d',
      tabBarLabelStyle: {fontSize: 11},
      tabBarPosition: isTabletLayout ? 'left' : 'bottom',
      tabBarVariant: isTabletLayout ? 'material' : 'uikit',
      tabBarLabelPosition: 'below-icon',
      tabBarItemStyle: isTabletLayout ? {height: 72} : undefined,
      tabBarStyle,
    }}>
      <Tab.Screen
        name="ChatList"
        component={ChatStack}
        options={({ route }) => ({
          title: 'Tin nhắn',
          tabBarBadge: totalUnread > 0 ? (totalUnread > 99 ? '99+' : totalUnread) : undefined,
          tabBarBadgeStyle: {backgroundColor: '#e74747', color: '#fff'},
          tabBarIcon: ({ color, size }) => (
            <Icon name="comments" color={color} size={size} />
          ),
          headerShown: false,
          tabBarStyle: isTabletLayout
            ? tabBarStyle
            : getFocusedRouteNameFromRoute(route) && getFocusedRouteNameFromRoute(route) !== 'ChatList'
              ? {display: 'none'}
              : tabBarStyle,
        })}
      />
      <Tab.Screen
        name="Directory"
        component={DirectoryScreen}
        options={{
          title: 'Danh bạ',
          tabBarIcon: ({ color, size }) => (
            <Icon name="address-book" color={color} size={size} />
          ),
          headerShown: false
        }}
      />
      <Tab.Screen
        name="Calls"
        component={CallsScreen}
        options={{
          title: 'Cuộc gọi',
          tabBarIcon: ({color, size}) => <Icon name="phone" color={color} size={size} />,
          headerShown: false,
        }}
      />
      <Tab.Screen
        name="User"
        children={() => <UserScreen onLogout={onLogout} />}
        options={{
          title: 'Cá nhân',
          tabBarIcon: ({ color, size }) => (
            <Icon name="user" color={color} size={size} />
          ),
          headerShown: false
        }}
      />
    </Tab.Navigator></CallProvider>
  );
}
