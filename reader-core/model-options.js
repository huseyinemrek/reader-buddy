// Builds <optgroup>/<option> nodes for linked accounts; shared by reader-core chat and wiki.
import { h } from './ui.js';

/** Builds <optgroup>/<option> entries for linked accounts; multi-level models share data-model and vary data-level. */
export function modelGroups(accounts, chosen) {
    return accounts.filter(account => account.linked && account.models?.length).map(account => h('optgroup', { label: account.name },
        account.models.flatMap(model => {
            const levels = model.levels?.length ? model.levels : [''];
            return levels.map(level => {
                const value = level ? `${account.id}/${model.id}/${level}` : `${account.id}/${model.id}`;
                const selected = chosen?.provider === account.id && chosen?.model === model.id && (!level || chosen?.level === level);
                return h('option', {
                    value,
                    selected,
                    'data-provider': account.id,
                    'data-id': model.id,
                    'data-think': level,
                    'data-model': levels.length > 1 ? model.name : undefined,
                    'data-level': levels.length > 1 ? level : undefined
                }, model.name);
            });
        })
    ));
}
