import { createContext, useContext, type ReactNode } from 'react';

export const SettingsSearchContext = createContext('');
const SettingsGroupContext = createContext('');
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();
function matches(query: string, text: string) {
  if (!query) return true;
  const haystack = normalize(text);
  return normalize(query).split(/\s+/).every(word => haystack.includes(word));
}

export function SettingsGroup({ id, title, keywords = '', children }: {
  id: string; title: string; keywords?: string; children: ReactNode;
}) {
  return <section className="settings-group" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <div className="settings-group-body">
      <SettingsGroupContext.Provider value={`${title} ${keywords}`}>{children}</SettingsGroupContext.Provider>
    </div>
  </section>;
}

export function SettingsRow({ id, searchText, className = '', children }: {
  id?: string; searchText: string; className?: string; children: ReactNode;
}) {
  const query = useContext(SettingsSearchContext);
  const group = useContext(SettingsGroupContext);
  return <div id={id} className={`settings-row ${className}`} hidden={!matches(query, `${group} ${searchText}`)}>{children}</div>;
}
