import { Children, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text as NativeText, TextInput as NativeTextInput, type TextInputProps, type TextProps } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { translateText, type UiLanguage } from '@dairyflow/utils';

const storageKey = 'dairyflow.ui-language';
const LanguageContext = createContext<{ language: UiLanguage; setLanguage: (language: UiLanguage) => void }>({
  language: 'en', setLanguage: () => undefined,
});

export function LocalizationProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<UiLanguage>('en');
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(storageKey).then((value) => {
      if (active) setLanguageState(value === 'mr' ? 'mr' : 'en');
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const setLanguage = (next: UiLanguage) => {
    setLanguageState(next);
    void SecureStore.setItemAsync(storageKey, next).catch(() => undefined);
  };
  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LocalizedText(props: TextProps) {
  const { language } = useLanguage();
  const { children, accessibilityLabel, ...rest } = props;
  return <NativeText {...rest} accessibilityLabel={accessibilityLabel ? translateText(accessibilityLabel, language) : undefined}>
    {Children.map(children, (child) => typeof child === 'string' ? translateText(child, language) : child)}
  </NativeText>;
}

export function LocalizedInput(props: TextInputProps) {
  const { language } = useLanguage();
  return <NativeTextInput {...props}
    placeholder={props.placeholder ? translateText(props.placeholder, language) : undefined}
    accessibilityLabel={props.accessibilityLabel ? translateText(props.accessibilityLabel, language) : undefined}
  />;
}

export function LanguageToggle() {
  const { language, setLanguage } = useLanguage();
  const next = language === 'en' ? 'mr' : 'en';
  return <Pressable accessibilityRole="button" accessibilityLabel={language === 'en' ? 'Switch to Marathi' : 'Switch to English'} onPress={() => setLanguage(next)} style={{ minHeight: 36, paddingHorizontal: 11, borderRadius: 9, borderWidth: 1, borderColor: '#e1e6ef', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
    <LocalizedText style={{ color: '#405dec', fontSize: 11, fontWeight: '700' }}>{language === 'en' ? 'मराठी' : 'English'}</LocalizedText>
  </Pressable>;
}
