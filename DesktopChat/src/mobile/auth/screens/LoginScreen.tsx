import React, {useEffect, useState} from 'react';
import logo from '../../assets/logo.png';
import NotifyModal from '../../components/NotifyModal';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/FontAwesome';
import {Image} from 'react-native';
import {LoginStyles} from './LoginScreen.styles';
import {loginAPI} from '../api/login.api';
import {
  getRememberedUsername,
  removeRememberedUsername,
  removeToken,
  setRememberedUsername,
  setToken,
} from '../utils/storage';
import {useAuthStore} from '../store/login.store';
import {connectSocket} from '../../utils/socket';

type LoginScreenProps = {
  onLogin: () => void;
};

const LoginScreen: React.FC<LoginScreenProps> = ({onLogin}) => {
  const {width} = useWindowDimensions();
  const tabletLayout = Platform.OS !== 'web' && width >= 1000;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [notify, setNotify] = useState({
    visible: false,
    message: '',
    type: 'error',
  });

  useEffect(() => {
    let active = true;
    getRememberedUsername()
      .then(username => {
        if (active && username) {
          setEmail(username);
          setRememberMe(true);
        }
      })
      .catch(error => console.warn('Không đọc được tài khoản đã lưu', error));
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async () => {
    if (!email || !password) {
      setNotify({
        visible: true,
        message: 'Vui lòng nhập đầy đủ thông tin',
        type: 'error',
      });
      return;
    }
    setIsLoading(true);
    const result = await loginAPI(email, password);
    setIsLoading(false);
    if (result.token) {
      useAuthStore.getState().loginSuccess(result, rememberMe);
      connectSocket(result.user.username, result.token);
      try {
        if (rememberMe) {
          await Promise.all([
            setToken(result.token),
            setRememberedUsername(result.user.username),
          ]);
        } else {
          await Promise.all([removeToken(), removeRememberedUsername()]);
        }
      } catch (error) {
        console.warn('Không lưu được tùy chọn đăng nhập', error);
      }
      if (onLogin) onLogin();
    } else if (result.error) {
      setNotify({visible: true, message: result.error, type: 'error'});
    } else {
      setNotify({visible: true, message: 'Đăng nhập thất bại!', type: 'error'});
    }
  };

  return (
    <SafeAreaView
      style={[
        LoginStyles.container,
        tabletLayout && LoginStyles.tabletContainer,
      ]}>
      <StatusBar
        barStyle={tabletLayout ? 'dark-content' : 'light-content'}
        backgroundColor="#1684E5"
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={LoginStyles.keyboardView}>
        <View
          style={[
            LoginStyles.pageLayout,
            tabletLayout && LoginStyles.tabletPageLayout,
          ]}>
          {tabletLayout && (
            <View style={LoginStyles.infoPanel}>
              <View style={LoginStyles.infoPanelContent}>
                <View style={LoginStyles.infoBrand}>
                  <View style={LoginStyles.infoBrandIcon}>
                    <Icon name="comments" size={38} color="#FFFFFF" />
                  </View>
                  <View style={LoginStyles.infoBrandTitleRow}>
                    <Text style={LoginStyles.infoBrandRed}>SOF</Text>
                    <Text style={LoginStyles.infoBrandBlue}> CHAT</Text>
                  </View>
                  <Text style={LoginStyles.infoSubtitle}>
                    Kết nối mọi cuộc trò chuyện
                  </Text>
                </View>

                <View style={LoginStyles.featureList}>
                  <View style={LoginStyles.featureCard}>
                    <Icon name="comments-o" size={25} color="#FFFFFF" />
                    <View style={LoginStyles.featureCopy}>
                      <Text style={LoginStyles.featureTitle}>
                        Trò chuyện tức thì
                      </Text>
                      <Text style={LoginStyles.featureDescription}>
                        Kết nối cá nhân và nhóm trong một nơi
                      </Text>
                    </View>
                  </View>
                  <View style={LoginStyles.featureCard}>
                    <Icon name="video-camera" size={25} color="#FFFFFF" />
                    <View style={LoginStyles.featureCopy}>
                      <Text style={LoginStyles.featureTitle}>
                        Gọi thoại và video
                      </Text>
                      <Text style={LoginStyles.featureDescription}>
                        Trao đổi trực tiếp ngay trong cuộc trò chuyện
                      </Text>
                    </View>
                  </View>
                  <View style={LoginStyles.featureCard}>
                    <Icon name="paperclip" size={25} color="#FFFFFF" />
                    <View style={LoginStyles.featureCopy}>
                      <Text style={LoginStyles.featureTitle}>
                        Chia sẻ nội dung
                      </Text>
                      <Text style={LoginStyles.featureDescription}>
                        Gửi hình ảnh, tài liệu và vị trí nhanh chóng
                      </Text>
                    </View>
                  </View>
                </View>
                <Text style={LoginStyles.infoFooter}>
                  © 2026 SOF CHAT · POWERED BY SOF.COM.VN
                </Text>
              </View>
            </View>
          )}

          <View
            style={[
              LoginStyles.formPanel,
              tabletLayout && LoginStyles.tabletFormPanel,
            ]}>
            <ScrollView
              contentContainerStyle={[
                LoginStyles.scrollContainer,
                tabletLayout && LoginStyles.tabletScrollContainer,
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled">
              <View
                style={[
                  LoginStyles.card,
                  tabletLayout && LoginStyles.tabletCard,
                ]}>
                <View
                  style={[
                    LoginStyles.brandHeader,
                    tabletLayout && LoginStyles.tabletBrandHeader,
                  ]}>
                  <View style={LoginStyles.brandTitleRow}>
                    <Text style={LoginStyles.brandRed}>SOF</Text>
                    <Text style={LoginStyles.brandBlue}> CHAT</Text>
                  </View>
                  <Text style={LoginStyles.brandSubtitle}>
                    Kết nối mọi cuộc trò chuyện
                  </Text>
                </View>

                <View
                  style={[
                    LoginStyles.logoCard,
                    tabletLayout && LoginStyles.tabletLogoCard,
                  ]}>
                  <Image
                    source={{uri: logo}}
                    style={[
                      LoginStyles.logoImage,
                      tabletLayout && LoginStyles.tabletLogoImage,
                    ]}
                  />
                </View>

                <Text
                  style={[
                    LoginStyles.title,
                    tabletLayout && LoginStyles.tabletTitle,
                  ]}>
                  Đăng nhập
                </Text>

                <View style={LoginStyles.formContainer}>
                  <View
                    style={[
                      LoginStyles.inputWrapper,
                      tabletLayout && LoginStyles.tabletInputWrapper,
                      LoginStyles.firstInput,
                    ]}>
                    <Icon name="user-o" size={21} color="#1679D7" />
                    <TextInput
                      accessibilityLabel="Tài khoản"
                      style={LoginStyles.textInput}
                      placeholder="Tài khoản"
                      placeholderTextColor="#8A96A6"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>

                  <View
                    style={[
                      LoginStyles.inputWrapper,
                      tabletLayout && LoginStyles.tabletInputWrapper,
                    ]}>
                    <Icon name="lock" size={21} color="#1679D7" />
                    <TextInput
                      accessibilityLabel="Mật khẩu"
                      style={LoginStyles.textInput}
                      placeholder="Mật khẩu"
                      placeholderTextColor="#8A96A6"
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                    />
                    <TouchableOpacity
                      style={LoginStyles.eyeButton}
                      onPress={() => setShowPassword(!showPassword)}
                      accessibilityRole="button"
                      accessibilityLabel={
                        showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'
                      }>
                      <Icon
                        name={showPassword ? 'eye' : 'eye-slash'}
                        size={19}
                        color="#8A96A6"
                      />
                    </TouchableOpacity>
                  </View>

                  <View
                    style={[
                      LoginStyles.optionsRow,
                      tabletLayout && LoginStyles.tabletOptionsRow,
                    ]}>
                    <TouchableOpacity
                      style={LoginStyles.rememberContainer}
                      onPress={() => setRememberMe(!rememberMe)}>
                      <View
                        style={[
                          LoginStyles.checkbox,
                          rememberMe && LoginStyles.checkboxChecked,
                        ]}>
                        {rememberMe && (
                          <Text style={LoginStyles.checkmark}>✓</Text>
                        )}
                      </View>
                      <Text style={LoginStyles.rememberText}>
                        Ghi nhớ đăng nhập
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity>
                      <Text style={LoginStyles.forgotText}>Quên mật khẩu?</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={[
                      LoginStyles.loginButton,
                      tabletLayout && LoginStyles.tabletLoginButton,
                      isLoading && LoginStyles.loginButtonLoading,
                    ]}
                    onPress={handleLogin}
                    activeOpacity={0.85}
                    disabled={isLoading}>
                    {isLoading ? (
                      <Text style={LoginStyles.loadingText}>
                        Đang đăng nhập...
                      </Text>
                    ) : (
                      <View style={LoginStyles.buttonContent}>
                        <Icon name="sign-in" size={19} color="#FFFFFF" />
                        <Text style={LoginStyles.loginButtonText}>
                          Đăng nhập
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>

                <Text style={LoginStyles.footerText}>
                  <Text style={LoginStyles.footerBlue}>© 2026 POWERED BY </Text>
                  <Text style={LoginStyles.footerRed}>SOF.COM.VN</Text>
                </Text>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
      <NotifyModal
        visible={notify.visible}
        type={notify.type as any}
        title={notify.type === 'error' ? 'Đăng nhập thất bại' : undefined}
        message={notify.message}
        onClose={() => setNotify({...notify, visible: false})}
      />
    </SafeAreaView>
  );
};

export default LoginScreen;
