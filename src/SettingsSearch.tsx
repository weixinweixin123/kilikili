import { Children, createContext, isValidElement, useContext, type ReactNode } from 'react';

export const SettingsSearchContext = createContext('');
export const SettingsCategoryContext = createContext<{ label: string; groups: readonly string[] } | null>(null);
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
  const category = useContext(SettingsCategoryContext);
  const context = `${title} ${keywords}`;
  const searching = Boolean(query.trim());
  const visible = !searching ? !category || category.groups.includes(id) : Children.toArray(children).some(child =>
    isValidElement<{ searchText: string }>(child) && child.type === SettingsRow &&
    matches(query, `${context} ${child.props.searchText}`));
  return <section className="settings-group" aria-labelledby={id} hidden={!visible}>
    <h2 id={id} hidden={!searching && category?.label === title}>{title}</h2>
    <SettingsGroupContext.Provider value={context}>{children}</SettingsGroupContext.Provider>
  </section>;
}

export function SettingsRow({ id, searchText, className = '', children }: {
  id?: string; searchText: string; className?: string; children: ReactNode;
}) {
  const query = useContext(SettingsSearchContext);
  const group = useContext(SettingsGroupContext);
  return <div id={id} className={`settings-row ${className}`} hidden={!matches(query, `${group} ${searchText}`)}>{children}</div>;
}
