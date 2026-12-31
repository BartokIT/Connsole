import React from 'react';
import { TerminalThemeSpec, WINDOWS_THEME_IDS } from '../data/terminalThemes';

/** Voci di un `<select>` per lo schema del terminale di sessioni e cartelle. */
export const TerminalThemeOptions: React.FC<{ themes: TerminalThemeSpec[] }> = ({ themes }) => {
  const isWindows = (t: TerminalThemeSpec) => WINDOWS_THEME_IDS.includes(t.id);
  const groups: [string, TerminalThemeSpec[]][] = [
    ['Chiaro o scuro', themes.filter(isWindows)],
    ['Altri schemi', themes.filter((t) => !isWindows(t) && !t.isCustom)],
    ['Personalizzati', themes.filter((t) => t.isCustom)],
  ];
  return (
    <>
      {groups
        .filter(([, items]) => items.length > 0)
        .map(([label, items]) => (
          <optgroup key={label} label={label}>
            {items.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name}
              </option>
            ))}
          </optgroup>
        ))}
    </>
  );
};
