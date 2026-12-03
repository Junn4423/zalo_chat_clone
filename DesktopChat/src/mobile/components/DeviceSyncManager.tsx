import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Modal, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import Icon from 'react-native-vector-icons/FontAwesome';
import {closeDeviceSync, refreshDeviceList, requestDeviceSync, respondToDeviceSync, subscribeDeviceSync, type DeviceSyncState} from '../services/ChatAPI/deviceSync';

const initialState: DeviceSyncState = {visible: false, devices: [], incoming: null, status: '', progress: 0, sentMessages: 0, receivedMessages: 0, error: '', activeSessionId: ''};

export default function DeviceSyncManager() {
  const [state, setState] = useState(initialState);
  const [busyDeviceId, setBusyDeviceId] = useState('');
  useEffect(() => subscribeDeviceSync(setState), []);

  const syncWith = async (device: DeviceSyncState['devices'][number]) => {
    setBusyDeviceId(device.socketId);
    await requestDeviceSync(device);
    setBusyDeviceId('');
  };

  return <Modal visible={state.visible} transparent animationType="fade" onRequestClose={closeDeviceSync}>
    <View style={{flex: 1, backgroundColor: 'rgba(15, 25, 38, 0.48)', justifyContent: 'center', alignItems: 'center', padding: 22}}>
      <View style={{width: '100%', maxWidth: 520, maxHeight: '84%', backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden', shadowColor: '#0b1d33', shadowOpacity: 0.2, shadowRadius: 22, elevation: 9}}>
        <View style={{paddingHorizontal: 22, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: '#edf1f5', flexDirection: 'row', alignItems: 'center'}}>
          <View style={{width: 42, height: 42, borderRadius: 14, backgroundColor: '#eaf3ff', alignItems: 'center', justifyContent: 'center', marginRight: 12}}><Icon name="exchange" size={18} color="#1877e8" /></View>
          <View style={{flex: 1}}><Text style={{fontSize: 18, fontWeight: '700', color: '#14283e'}}>Đồng bộ thiết bị</Text><Text style={{fontSize: 12, color: '#7d8b99', marginTop: 3}}>Gộp dữ liệu chat giữa các thiết bị cùng tài khoản</Text></View>
          {!state.activeSessionId && <TouchableOpacity onPress={closeDeviceSync} accessibilityLabel="Đóng đồng bộ" style={{padding: 8}}><Icon name="times" size={18} color="#7d8b99" /></TouchableOpacity>}
        </View>

        <ScrollView contentContainerStyle={{padding: 20}}>
          {state.incoming ? <View style={{padding: 16, backgroundColor: '#f4f8ff', borderRadius: 14, borderWidth: 1, borderColor: '#dbeaff'}}>
            <Text style={{fontSize: 15, fontWeight: '700', color: '#1d3550'}}>{state.incoming.from.label} muốn đồng bộ với thiết bị này</Text>
            <Text style={{fontSize: 13, lineHeight: 19, color: '#65788c', marginTop: 6}}>Tin nhắn và file được gộp vào dữ liệu cục bộ trên cả hai thiết bị. Máy chủ chỉ chuyển dữ liệu trong lúc đồng bộ.</Text>
            <View style={{flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16}}>
              <TouchableOpacity onPress={() => void respondToDeviceSync(false)} style={{paddingVertical: 10, paddingHorizontal: 16, marginRight: 8}}><Text style={{fontWeight: '600', color: '#6c7b8a'}}>Từ chối</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => void respondToDeviceSync(true)} style={{paddingVertical: 10, paddingHorizontal: 18, borderRadius: 10, backgroundColor: '#1877e8'}}><Text style={{fontWeight: '700', color: '#fff'}}>Chấp nhận</Text></TouchableOpacity>
            </View>
          </View> : <>
            <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: 12}}>
              <Text style={{fontSize: 14, fontWeight: '700', color: '#25384c', flex: 1}}>Thiết bị đang trực tuyến</Text>
              <TouchableOpacity onPress={() => void refreshDeviceList()} style={{flexDirection: 'row', alignItems: 'center', padding: 7}}><Icon name="refresh" size={13} color="#1877e8" /><Text style={{fontSize: 12, color: '#1877e8', marginLeft: 6}}>Làm mới</Text></TouchableOpacity>
            </View>
            {state.devices.map(device => <View key={device.socketId} style={{flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#edf1f5', borderRadius: 13, padding: 13, marginBottom: 9}}>
              <View style={{width: 38, height: 38, borderRadius: 13, backgroundColor: '#f2f6fa', alignItems: 'center', justifyContent: 'center', marginRight: 11}}><Icon name={device.platform === 'web' ? 'laptop' : 'mobile'} size={17} color="#536b82" /></View>
              <View style={{flex: 1}}><Text style={{fontWeight: '700', color: '#263c52'}}>{device.label}</Text><Text style={{fontSize: 11, color: '#8b98a5', marginTop: 3}}>{device.platform === 'web' ? 'Desktop' : 'Mobile'} · đang mở SOF CHAT</Text></View>
              <TouchableOpacity disabled={Boolean(state.activeSessionId) || busyDeviceId === device.socketId} onPress={() => void syncWith(device)} style={{paddingVertical: 9, paddingHorizontal: 13, borderRadius: 9, backgroundColor: '#eaf3ff'}}>
                {busyDeviceId === device.socketId ? <ActivityIndicator size="small" color="#1877e8" /> : <Text style={{fontSize: 12, fontWeight: '700', color: '#1877e8'}}>Đồng bộ</Text>}
              </TouchableOpacity>
            </View>)}
            {!state.devices.length && <View style={{alignItems: 'center', paddingVertical: 24}}><Icon name="laptop" size={27} color="#aebbc8" /><Text style={{fontSize: 13, color: '#718195', marginTop: 11, textAlign: 'center'}}>Mở SOF CHAT và đăng nhập cùng tài khoản trên thiết bị còn lại, sau đó làm mới danh sách.</Text></View>}
          </>}

          {!!state.status && <Text style={{fontSize: 12, lineHeight: 18, color: '#53677b', marginTop: 10}}>{state.status}</Text>}
          {!!state.activeSessionId || state.progress === 100 || state.sentMessages > 0 || state.receivedMessages > 0 ? <Text style={{fontSize: 11, lineHeight: 17, color: '#718195', marginTop: 5}}>Đã gửi {state.sentMessages} · Đã nhận/gộp {state.receivedMessages} tin nhắn</Text> : null}
          {!!state.activeSessionId && <View style={{marginTop: 12}}><View style={{height: 7, borderRadius: 5, backgroundColor: '#e8edf2', overflow: 'hidden'}}><View style={{height: '100%', width: `${state.progress}%`, backgroundColor: '#1877e8'}} /></View><Text style={{fontSize: 11, color: '#8090a0', marginTop: 6}}>{state.progress}%</Text></View>}
          {!!state.error && <Text style={{fontSize: 12, color: '#c63e43', marginTop: 8}}>{state.error}</Text>}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
