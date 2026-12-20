import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { translateText, type UiLanguage } from '@dairyflow/utils';

interface LanguageContextValue {
  language: UiLanguage;
  setLanguage: (language: UiLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue>({ language: 'en', setLanguage: () => undefined });
const textSources = new WeakMap<Text, { source: string; rendered: string }>();
const attributeSources = new WeakMap<Element, Map<string, { source: string; rendered: string }>>();
const attributeNames = ['placeholder', 'title', 'aria-label', 'aria-description'];

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<UiLanguage>(() => {
    try { return localStorage.getItem('dairyflow.ui-language') === 'mr' ? 'mr' : 'en'; }
    catch { return 'en'; }
  });

  useEffect(() => {
    try { localStorage.setItem('dairyflow.ui-language', language); } catch { /* The current selection still applies for this app session. */ }
  }, [language]);

  return <LanguageContext.Provider value={{ language, setLanguage }}><LocalizationObserver language={language} />{children}</LanguageContext.Provider>;
}

function shouldIgnoreText(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return true;
  if (parent.closest('script,style,svg,textarea,code,pre,[data-i18n-ignore],.tenant-chip,.customer-code-cell,.customer-search-wrap,.customer-results')) return true;
  const cell = parent.closest('td');
  return Boolean(cell && !parent.closest('button,a,input,select'));
}

function translateTextNode(node: Text, language: UiLanguage) {
  if (shouldIgnoreText(node)) return;
  const known = textSources.get(node);
  const source = known && node.data === known.rendered ? known.source : node.data;
  const rendered = translateText(source, language);
  textSources.set(node, { source, rendered });
  if (node.data !== rendered) node.data = rendered;
}

function translateAttributes(element: Element, language: UiLanguage) {
  if (element.closest('[data-i18n-ignore]')) return;
  let sources = attributeSources.get(element);
  if (!sources) { sources = new Map(); attributeSources.set(element, sources); }
  for (const name of attributeNames) {
    const value = element.getAttribute(name);
    if (value === null) continue;
    const known = sources.get(name);
    const source = known && value === known.rendered ? known.source : value;
    const rendered = translateText(source, language);
    sources.set(name, { source, rendered });
    if (value !== rendered) element.setAttribute(name, rendered);
  }
}

function translateTree(root: ParentNode, language: UiLanguage) {
  if (root instanceof Element) translateAttributes(root, language);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) translateTextNode(node as Text, language);
  if (root instanceof Element) root.querySelectorAll('*').forEach((element) => translateAttributes(element, language));
}

function LocalizationObserver({ language }: { language: UiLanguage }) {
  useEffect(() => {
    if (!document.body) return;
    translateTree(document.body, language);
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'characterData' && change.target.nodeType === Node.TEXT_NODE) {
          translateTextNode(change.target as Text, language);
        } else if (change.type === 'attributes' && change.target instanceof Element) {
          translateAttributes(change.target, language);
        } else {
          change.addedNodes.forEach((node) => {
            if (node instanceof Element) translateTree(node, language);
            else if (node.nodeType === Node.TEXT_NODE) translateTextNode(node as Text, language);
          });
        }
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributeNames });
    return () => observer.disconnect();
  }, [language]);
  return null;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageToggle({ className = '' }: { className?: string }) {
  const { language, setLanguage } = useLanguage();
  const next = language === 'en' ? 'mr' : 'en';
  return <button className={`language-toggle ${className}`} type="button" data-i18n-ignore="true" onClick={() => setLanguage(next)} aria-label={language === 'en' ? 'Switch to Marathi' : 'Switch to English'} title={language === 'en' ? 'Switch to Marathi' : 'Switch to English'}><Languages size={14} /><span>{language === 'en' ? 'मराठी' : 'English'}</span></button>;
}
