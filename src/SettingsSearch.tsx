import { Children, createContext, isValidElement, useContext, type ReactNode } from 'react';

export const SettingsSearchContext = createContext('');
const SettingsGroupContext = createContext('');
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();
function matches(query: string, text: string) {
  const haystack = normalize(text);
  return normalize(query).split(/\s+/).every(word => haystack.includes(word));
}

export function SettingsGroup({ id, title, keywords = '', children }: {
  id: string; title: string; keywords?: string; children: ReactNode;
}) {
  const query = useContext(SettingsSearchContext);
  const context = `${title} ${keywords}`;
  const visible = !query.trim() || Children.toArray(children).some(child =>
    isValidElement<{ searchText: string }>(child) && child.type === SettingsRow &&
    matches(query, `${context} ${child.props.searchText}`));
  return <section className="settings-group" aria-labelledby={id} hidden={!visible}>
    <h2 id={id}>{title}</h2>
    <SettingsGroupContext.Provider value={context}>{children}</SettingsGroupContext.Provider>
  </section>;
}

export function SettingsRow({ searchText, className = '', children }: {
  searchText: string; className?: string; children: ReactNode;
}) {
  const query = useContext(SettingsSearchContext);
  const group = useContext(SettingsGroupContext);
  return <div className={`settings-row ${className}`} hidden={!matches(query, `${group} ${searchText}`)}>{children}</div>;
}
