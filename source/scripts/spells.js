//Set the Spell DCs based on the tier and dfficulty of the spell.
on('change:repeating_spells:tier-of-spell', function() {
    getAttrs(['repeating_spells_tier-of-spell'], function(values) {
        const spellTier = values['repeating_spells_tier-of-spell'];

        if (!spellTier) return;

        const [tier, difficulty] = spellTier.split('-').map(Number);
        const [dc1, dc2, dc3] = spellTierDCs[tier][difficulty];
        const attrs = {};
        attrs['repeating_spells_spell-dc1'] = dc1;
        attrs['repeating_spells_spell-dc2'] = dc2;
        attrs['repeating_spells_spell-dc3'] = dc3;
        setAttrs(attrs, { silent: true });
    });
});

function restoreSpellSlots(type) {
    const setattrs = {};
    getSectionIDs('repeating_spells', function(ids) {
        const totalSpells = ids.length;
        if(totalSpells === 0) {
            log("Spell Recovery","No spells on character sheet...exiting restoreSpellSlots","darkgreen");
            return;
        }
        const fields = [];
        ids.forEach(function (id) {
            fields.push(`repeating_spells_${id}_spell`);
            fields.push(`repeating_spells_${id}_spell-slot_max`);
            fields.push(`repeating_spells_${id}_spell-manual-reset`);
            fields.push(`repeating_spells_${id}_tier-of-spell`);
        });
        getAttrs(fields, function(value) {
            ids.forEach(function(id) {
                const spellName = value[`repeating_spells_${id}_spell`] || "unknown spell";
                const slotMax = parseInt(value[`repeating_spells_${id}_spell-slot_max`], 10) || 0;
                const manualReset = parseInt(value[`repeating_spells_${id}_spell-manual-reset`], 10) || 0;
                const spellTier = value[`repeating_spells_${id}_tier-of-spell`];
                //set spell-slot = to max
                if (manualReset) {
                    log("Spell Recovery", `Can't restore ${spellName}, because it's manual reset only`, "darkgreen");
                }
                else if (type === "tier0" && spellTier !== "0-0") {
                    log("Spell Recovery", `Skipping ${spellName}, because it's not a Tier 0 spell`, "darkgreen");
                }
                else {
                    setattrs[`repeating_spells_${id}_spell-slot`] = slotMax;
                }
            });

            if (Object.keys(setattrs).length > 0) {
                setAttrs(setattrs);
            }
        });
    });
}

function spellTotalCalculations() {
    // Get the IDs of all the spells to get a count of total number of unique spells
    const setattrs = {};
    getSectionIDs('repeating_spells', function (ids) {
        const totalUniqueSpells = ids.length;
        setattrs['total_known_distinct'] = totalUniqueSpells;
        if(totalUniqueSpells === 0) {
            setattrs['total_known_copies'] = 0;
            setattrs['total_known_in_memory'] = 0;
            setAttrs(setattrs);
            return;
        }
        // get total Copies and total in memory
        // will need to sum attr_spell-copies for total copies known
        // will need to sum attr_spell-slot for total in memory
        // will need to exclude any that are innate (attr_spell-innate)
        const fields = [];
        ids.forEach(function (id) {
            fields.push(`repeating_spells_${id}_spell-copies`);
            fields.push(`repeating_spells_${id}_spell-slot`);
            fields.push(`repeating_spells_${id}_spell-innate`);
        });
        getAttrs(fields, function (values) {
            let totalCopies = 0;
            let totalInMemory = 0;
            ids.forEach(function (id) {
                const innate = values[`repeating_spells_${id}_spell-innate`] === '1';
                if (!innate) {
                    totalCopies += parseInt(values[`repeating_spells_${id}_spell-copies`], 10) || 0;
                    totalInMemory += parseInt(values[`repeating_spells_${id}_spell-slot`], 10) || 0;
                }
            });
            setattrs['total_known_copies'] = totalCopies;
            setattrs['total-spells-in-memory'] = totalInMemory;
            setAttrs(setattrs);
        });
    });
}

const SPELL_CAST_HISTORY_LIMIT = 10;

const SPELL_ROW_SUFFIXES = [
    'whisper_spellaltdamage',
    'whisper_spelldamage',
    'whisper_spellcast',
    'spellaltdamage',
    'spelldamage',
    'spellcast',
    'spell'
];

const getRepeatingSpellRowId = sourceAttribute => {
    const prefix = 'repeating_spells_';
    if (!sourceAttribute || !sourceAttribute.startsWith(prefix)) {
        return '';
    }

    const remainder = sourceAttribute.slice(prefix.length);
    const suffix = SPELL_ROW_SUFFIXES.find(candidate => remainder.endsWith(`_${candidate}`));
    return suffix ? remainder.slice(0, -(`_${suffix}`).length) : '';
};

const buildSpellActionName = (rowId, actionName) =>
    `repeating_spells_${rowId}_${actionName}`;

const syncSpellActionCall = rowId => {
    if (!rowId) {
        return;
    }
    getAttrs(['character_name'], values => {
        const characterName = values.character_name || 'character_name';
        setAttrs({
            [`repeating_spells_${rowId}_spell-action-call`]: `%{${characterName}|${buildSpellActionName(rowId, 'spellcast')}}`
        }, { silent: true });
    });
};

const syncAllSpellActionCalls = () => {
    getSectionIDs('repeating_spells', ids => {
        ids.forEach(syncSpellActionCall);
    });
};

const parseSpellHistory = historyValue => {
    try {
        const parsed = JSON.parse(historyValue || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        log('Spell Cast History Parse', `Unable to parse spell cast history: ${error.message}`, deltaColor);
        return [];
    }
};

const hasBalancedParens = expression => {
    let depth = 0;
    for (const char of expression) {
        if (char === '(') {
            depth += 1;
        } else if (char === ')') {
            depth -= 1;
            if (depth < 0) {
                return false;
            }
        }
    }
    return depth === 0;
};

const isValidInlineRollExpression = expression => {
    const trimmedExpression = String(expression || '').trim();
    if (!trimmedExpression || !/\d/.test(trimmedExpression)) {
        return false;
    }
    if (/[{}\[\]|~"'`;:$]/.test(trimmedExpression)) {
        return false;
    }
    if (!hasBalancedParens(trimmedExpression)) {
        return false;
    }
    return /^[A-Za-z0-9dcsfkhlodr!<>=+\-*/%(),.\s?]+$/.test(trimmedExpression);
};

const addLegendaryDamageToFormula = (baseDamage, specialDamage) => {
    const baseExpression = String(baseDamage || '').trim();
    const specialExpression = String(specialDamage || '').trim();
    if (!isValidInlineRollExpression(baseExpression) || !isValidInlineRollExpression(specialExpression)) {
        return '';
    }

    const replaceableTerm = /(?:\d*d\d+[A-Za-z0-9!<>=]*\s*(?:[+\-]\s*\d+)*)/i;
    if (!replaceableTerm.test(baseExpression)) {
        return `(${baseExpression}) + (${specialExpression})`;
    }

    return baseExpression.replace(replaceableTerm, match => `(${match}+${specialExpression})`);
};

const replaceFailureDamageFormula = (baseDamage, specialDamage) => {
    const baseExpression = String(baseDamage || '').trim();
    const specialExpression = String(specialDamage || '').trim();
    if (!isValidInlineRollExpression(baseExpression) || !isValidInlineRollExpression(specialExpression)) {
        return '';
    }

    const replaceableTerm = /(?:\d*d\d+[A-Za-z0-9!<>=]*\s*(?:[+\-]\s*\d+)*)/i;
    if (!replaceableTerm.test(baseExpression)) {
        return specialExpression;
    }

    return baseExpression.replace(replaceableTerm, `(${specialExpression})`);
};

const getSpellTierData = (values, rowId, dcKeys) =>
    dcKeys
        .map(dcKey => ({
            key: dcKey,
            dc: parseInt(values[`repeating_spells_${rowId}_spell-${dcKey}`], 10) || 0,
            damage: values[`repeating_spells_${rowId}_${dcKey}-damage`] || '',
            altDamage: values[`repeating_spells_${rowId}_${dcKey}-alt-damage`] || '',
            specialDamage: values[`repeating_spells_${rowId}_${dcKey}-special-damage`] || '',
            specialReplace: values[`repeating_spells_${rowId}_${dcKey}-special-replace`] === '1'
        }))
        .filter(tier => tier.dc > 0)
        .sort((left, right) => left.dc - right.dc);

const buildSpellDamageButtons = (rowId, castState, whisper = false) => {
    const baseAction = whisper ? 'whisper_spell' : 'spell';
    const buttonParts = [];

    if (castState.damage) {
        buttonParts.push(`{{damagebutton=[^{damage}](~${buildSpellActionName(rowId, `${baseAction}damage`)})}}`);
    }
    /*
    if (castState.altDamage) {
        buttonParts.push(`{{altdamagebutton=[^{damage-failed}](~${buildSpellActionName(rowId, `${baseAction}altdamage`)})}}`);
    }
    */

    return buttonParts.join(' ');
};

const buildSpellDcButtonFields = (rowId, values, dcKeys, whisper, failureDcKey) => {
    const buttonFields = [];
    dcKeys.forEach(dcKey => {
        const castState = {
            damage: isValidInlineRollExpression(values[`repeating_spells_${rowId}_${dcKey}-damage`]) ? values[`repeating_spells_${rowId}_${dcKey}-damage`].trim() : '',
            altDamage: dcKey === failureDcKey && isValidInlineRollExpression(values[`repeating_spells_${rowId}_${dcKey}-alt-damage`])
                ? values[`repeating_spells_${rowId}_${dcKey}-alt-damage`].trim()
                : ''
        };
        const buttonString = buildSpellDamageButtons(rowId, castState, whisper);
        if (buttonString) {
            buttonFields.push(
                buttonString
                    .replace(/altdamagebutton/g, '__ALT_DAMAGE__')
                    .replace(/damagebutton/g, '__BASE_DAMAGE__')
                    .replace(/__BASE_DAMAGE__/g, `${dcKey}damagebutton`)
                    .replace(/__ALT_DAMAGE__/g, `${dcKey}altdamagebutton`)
            );
        }
    });
    return buttonFields.length ? `{{buttons=1}} ${buttonFields.join(' ')}` : '';
};

const getSpellCastState = (values, rowId, originalRollId) => {
    const history = parseSpellHistory(values[`repeating_spells_${rowId}_spell-cast-history`]);
    const matchedRoll = originalRollId ? history.find(entry => entry.rollId === originalRollId) : null;
    if (matchedRoll) {
        return matchedRoll;
    }
    const lastRollId = values[`repeating_spells_${rowId}_spell-last-cast-rollid`];
    return lastRollId ? history.find(entry => entry.rollId === lastRollId) || null : null;
};

const storeSpellCastState = (rowId, values, state) => {
    const historyField = `repeating_spells_${rowId}_spell-cast-history`;
    const history = parseSpellHistory(values[historyField]);
    const nextHistory = [
        state,
        ...history.filter(entry => entry && entry.rollId && entry.rollId !== state.rollId)
    ].slice(0, SPELL_CAST_HISTORY_LIMIT);

    const setattrs = {};
    setattrs[historyField] = JSON.stringify(nextHistory);
    setattrs[`repeating_spells_${rowId}_spell-last-cast-rollid`] = state.rollId;
    setAttrs(setattrs, { silent: true });
};

const updateSpellSlotsAfterCast = (castRowId, criticalSuccess) => {
    const castSlot = `repeating_spells_${castRowId}_spell-slot`;
    const spendSlotAndRefresh = ids => {
        const rows = ids.map(id => `repeating_spells_${id}`);
        const fields = [castSlot, ...rows.flatMap(row => [`${row}_spell-complex`, `${row}_spell-manual-reset`, `${row}_spell-slot_max`])];
        getAttrs(fields, values => {
            const currentSlots = parseInt(values[castSlot], 10) || 0;
            const setattrs = { [castSlot]: Math.max(0, currentSlots - 1) };
            rows.forEach(row => {
                const isComplex = Number(values[`${row}_spell-complex`]) === 1;
                const manualReset = Number(values[`${row}_spell-manual-reset`]) === 1;
                if (!isComplex && !manualReset) {
                    setattrs[`${row}_spell-slot`] = values[`${row}_spell-slot_max`] || 0;
                }
            });
            setAttrs(setattrs, { silent: true }, spellTotalCalculations);
        });
    };
    if (criticalSuccess) {
        getSectionIDs('repeating_spells', spendSlotAndRefresh);
    } else {
        spendSlotAndRefresh([]);
    }
};

const showSpellCastPopup = (message) => {
    startRoll(
        `!&{template:roll} {{notes=?{${message}|OK}}}`,
        results => finishRoll(results.rollId)
    );
};

const runSpellCast = whisper => eventInfo => {
    const rowId = getRepeatingSpellRowId(eventInfo.sourceAttribute);
    if (!rowId) {
        return;
    }

    const fields = [
        'character_name',
        'condition',
        'mana-tap_bonus',
        'legendary_points',
        'diamond_dust',
        'towerless-wizard',
        'favored-school',
        'unfavored-school-1',
        'unfavored-school-2',
        `repeating_spells_${rowId}_spell`,
        `repeating_spells_${rowId}_spell-complex`,
        `repeating_spells_${rowId}_spell-school`,
        `repeating_spells_${rowId}_spell-favored-mod`,
        `repeating_spells_${rowId}_spell-unfavored-mod`,
        `repeating_spells_${rowId}_spell-diamond-dust-cost`,
        `repeating_spells_${rowId}_spell-tier`,
        `repeating_spells_${rowId}_spell-casting-time`,
        `repeating_spells_${rowId}_spell-range`,
        `repeating_spells_${rowId}_spell-duration`,
        `repeating_spells_${rowId}_spell-effect`,
        `repeating_spells_${rowId}_spell-effect2`,
        `repeating_spells_${rowId}_spell-effect3`,
        `repeating_spells_${rowId}_spell-special`,
        `repeating_spells_${rowId}_spell-dc1`,
        `repeating_spells_${rowId}_spell-dc2`,
        `repeating_spells_${rowId}_spell-dc3`,
        `repeating_spells_${rowId}_dc1-damage`,
        `repeating_spells_${rowId}_dc1-alt-damage`,
        `repeating_spells_${rowId}_dc1-special-damage`,
        `repeating_spells_${rowId}_dc1-special-replace`,
        `repeating_spells_${rowId}_dc2-damage`,
        `repeating_spells_${rowId}_dc2-alt-damage`,
        `repeating_spells_${rowId}_dc2-special-damage`,
        `repeating_spells_${rowId}_dc2-special-replace`,
        `repeating_spells_${rowId}_dc3-damage`,
        `repeating_spells_${rowId}_dc3-alt-damage`,
        `repeating_spells_${rowId}_dc3-special-damage`,
        `repeating_spells_${rowId}_dc3-special-replace`,
        `repeating_spells_${rowId}_spell-slot`,
        `repeating_spells_${rowId}_spell-slot_max`,
        `repeating_spells_${rowId}_spell-cast-history`
    ];

    getAttrs(fields, values => {
        const characterName = values.character_name || 'Character';
        const spellName = values[`repeating_spells_${rowId}_spell`] || 'Spell';
        const spellSlots = parseInt(values[`repeating_spells_${rowId}_spell-slot`], 10) || 0;
        const manaTapBonus = parseInt(values['mana-tap_bonus'], 10) || 0;
        const condition = parseSignedValue(values.condition);
        const legendaryPointsTotal = parseInt(values.legendary_points, 10) || 0;
        const whisperPrefix = whisper ? '/w gm ' : '';

        const dustCost = Math.max(0, Number(values[`repeating_spells_${rowId}_spell-diamond-dust-cost`]) || 0);
        const availableDust = Math.max(0, Number(values.diamond_dust) || 0);
        if (dustCost > availableDust) {
            showSpellCastPopup(`Not enough diamond dust to cast this spell. You need ${dustCost} and have ${availableDust}.`);
            return;
        }
        if (spellSlots <= 0) {
            showSpellCastPopup(`No spell slots remain for ${spellName}.`);
            return;
        }

        const spellSchool = values[`repeating_spells_${rowId}_spell-school`] || 'abjuration';
        const criticalThreshold = Number(values['towerless-wizard']) === 1 ? 19 : 20;
        const castTerms = [`1d20cs>${criticalThreshold}cf1`, `${manaTapBonus}[^{mana-tap}]`];
        if (spellSchool === values['favored-school']) {
            const favoredMod = toInt(values[`repeating_spells_${rowId}_spell-favored-mod`]);
            castTerms.push(`${favoredMod}[^{favored-spell-mod}]`);
        }
        if ([values['unfavored-school-1'], values['unfavored-school-2']].includes(spellSchool)) {
            const unfavoredMod = -Math.abs(toInt(values[`repeating_spells_${rowId}_spell-unfavored-mod`]));
            castTerms.push(`${unfavoredMod}[^{unfavored-spell-mod}]`);
        }
        castTerms.push(`${condition}[Condition]`, '@{multi-action-penalty}[^{multi-action-penalty}]', '?{Additional Modifiers|0}[Modifier]');
        const spellTier = values[`repeating_spells_${rowId}_spell-tier`] || '';
        const castingTime = values[`repeating_spells_${rowId}_spell-casting-time`] || '';
        const spellRange = values[`repeating_spells_${rowId}_spell-range`] || '';
        const spellDuration = values[`repeating_spells_${rowId}_spell-duration`] || '';
        const effect1 = values[`repeating_spells_${rowId}_spell-effect`] || '';
        const effect2 = values[`repeating_spells_${rowId}_spell-effect2`] || '';
        const effect3 = values[`repeating_spells_${rowId}_spell-effect3`] || '';
        const special = values[`repeating_spells_${rowId}_spell-special`] || '';
        const dc1 = parseInt(values[`repeating_spells_${rowId}_spell-dc1`], 10) || 0;
        const dc2 = parseInt(values[`repeating_spells_${rowId}_spell-dc2`], 10) || 0;
        const dc3 = parseInt(values[`repeating_spells_${rowId}_spell-dc3`], 10) || 0;
        const isComplex = Number(values[`repeating_spells_${rowId}_spell-complex`]) === 1;
        const dcKeys = isComplex ? ['dc2'] : ['dc1', 'dc2', 'dc3'];
        const spellTiers = getSpellTierData(values, rowId, dcKeys);
        const failureTier = spellTiers[0] || { key: dcKeys[0], dc: 0, altDamage: '', specialDamage: '' };

        const spellButtons = buildSpellDcButtonFields(rowId, values, dcKeys, whisper, failureTier.key);
        const legendaryPointField = legendaryPointsTotal > 0
            ? '{{legendary-point=?{Use a Legendary Point to ENHANCE your spell?|No,[[0]]|Yes,[[1]]}}}'
            : '{{legendary-point=[[0]]}}';
        const rollTemplate = `${whisperPrefix}&{template:roll} {{customd20=1}} {{spellcast=roll}} {{name=${characterName}}} {{title=${spellName}}} {{roll=[[${castTerms.join(' + ')}]]}} {{critical-success=[[0]]}} {{critical-failure=[[0]]}} {{cast-critical-success=[[0]]}} {{resolved-tier=[[0]]}} {{school=^{${spellSchool}}}} {{tier=${spellTier}}} {{castingtime=${castingTime}}} {{range=${spellRange}}} {{duration=${spellDuration}}} ${legendaryPointField} {{effect1=${effect1}}} {{effect2=${effect2}}} {{effect3=${effect3}}} {{special=${special}}} {{dc1=[[${dc1}]]}} {{dc2=[[${dc2}]]}} {{dc3=[[${dc3}]]}} ${spellButtons}`;

        startRoll(rollTemplate, results => {
            const d20State = getPrimaryD20State(results.results.roll, criticalThreshold);
            const naturalRoll = d20State.naturalRoll;
            const legendaryPoint = parseInt(results.results['legendary-point'] && results.results['legendary-point'].result, 10) || 0;
            const totalRoll = parseInt(results.results.roll.result, 10) || 0;
            const isCriticalFailure = !!d20State.criticalFailure;
            const matchedTierByTotal = [...spellTiers].reverse().find(tier => totalRoll >= tier.dc) || null;
            const selectedTier = isCriticalFailure
                ? null
                : matchedTierByTotal;
            const success = selectedTier ? 1 : 0;
            const resolvedDc = selectedTier ? selectedTier.dc : 0;
            const matchedDcKey = selectedTier ? selectedTier.key : '';
            const resolvedTier = matchedDcKey === 'dc1' ? 1 : matchedDcKey === 'dc2' ? 2 : matchedDcKey === 'dc3' ? 3 : 0;
            const successDamage = legendaryPoint && selectedTier && selectedTier.specialReplace
                ? String(selectedTier.specialDamage || '').trim()
                : legendaryPoint
                    ? addLegendaryDamageToFormula(selectedTier && selectedTier.damage, selectedTier && selectedTier.specialDamage)
                    : '';
            const failureAltDamage = legendaryPoint && failureTier.specialReplace
                ? replaceFailureDamageFormula(failureTier.altDamage, failureTier.specialDamage)
                : '';
            const additiveFailureAltDamage = legendaryPoint && !failureTier.specialReplace
                ? addLegendaryDamageToFormula(failureTier.altDamage, failureTier.specialDamage)
                : '';

            const castState = {
                rollId: results.rollId,
                damage: !isCriticalFailure && isValidInlineRollExpression(successDamage || (selectedTier && selectedTier.damage))
                    ? String(successDamage || (selectedTier && selectedTier.damage)).trim()
                    : '',
                altDamage: !isCriticalFailure && isValidInlineRollExpression(failureAltDamage || additiveFailureAltDamage || failureTier.altDamage)
                    ? String(failureAltDamage || additiveFailureAltDamage || failureTier.altDamage).trim()
                    : '',
                legendaryPoint,
                selectedDcKey: selectedTier ? selectedTier.key : '',
                failureDcKey: failureTier.key,
                success,
                naturalRoll,
                resolvedDc
            };
            storeSpellCastState(rowId, values, castState);

            updateSpellSlotsAfterCast(rowId, d20State.criticalSuccess);

            if (legendaryPoint) {
                setAttrs({
                    legendary_points: Math.max(legendaryPointsTotal - 1, 0)
                }, { silent: true });
            }

            finishRoll(results.rollId, {
                'critical-success': d20State.criticalSuccess,
                'critical-failure': d20State.criticalFailure,
                'cast-critical-success': isComplex && !success ? 0 : d20State.criticalSuccess,
                'resolved-tier': resolvedTier
            });
            if (dustCost > 0) {
                // The balance may have changed while the player answered the roll prompts.
                getAttrs(['diamond_dust'], current => {
                    const balance = Number(current.diamond_dust) || 0;
                    setAttrs({ diamond_dust: Math.max(0, balance - dustCost) });
                });
            }
        });
    });
};

const runSpellDamage = ({ whisper = false, damageType = 'damage' } = {}) => eventInfo => {
    const rowId = getRepeatingSpellRowId(eventInfo.sourceAttribute);
    if (!rowId) {
        return;
    }

    const fields = [
        'character_name',
        `repeating_spells_${rowId}_spell`,
        `repeating_spells_${rowId}_spell-cast-history`,
        `repeating_spells_${rowId}_spell-last-cast-rollid`
    ];

    getAttrs(fields, values => {
        const castState = getSpellCastState(values, rowId, eventInfo.originalRollId);
        if (!castState) {
            return;
        }

        const characterName = values.character_name || 'Character';
        const spellName = values[`repeating_spells_${rowId}_spell`] || 'Spell';
        const whisperPrefix = whisper ? '/w gm ' : '';
        let baseFormula = damageType === 'altDamage' ? castState.altDamage : castState.damage;
        //baseFormula += " + [[?{Additional Damage Mod|0}]]";

        if (!isValidInlineRollExpression(baseFormula)) {
            return;
        }

        baseFormula += ' + ?{Additional Damage Mod|0}[Additional Mod (?{Additional Damage Mod|0})]';

        startRoll(
            `${whisperPrefix}&{template:roll} {{name=${characterName}}} {{title=${spellName}}} {{damageroll=yes}} {{normaldamage=yes}} {{dmg=[[${baseFormula}]]}}`,
            results => finishRoll(results.rollId)
        );
    });
};

on('clicked:repeating_spells:spellcast', runSpellCast(false));
on('clicked:repeating_spells:whisper_spellcast', runSpellCast(true));
on('clicked:repeating_spells:spelldamage', runSpellDamage({ damageType: 'damage' }));
on('clicked:repeating_spells:spellaltdamage', runSpellDamage({ damageType: 'altDamage' }));
on('clicked:repeating_spells:whisper_spelldamage', runSpellDamage({ whisper: true, damageType: 'damage' }));
on('clicked:repeating_spells:whisper_spellaltdamage', runSpellDamage({ whisper: true, damageType: 'altDamage' }));
on('sheet:opened', syncAllSpellActionCalls);
on('change:character_name', syncAllSpellActionCalls);
on('change:repeating_spells:spell', eventInfo => {
    syncSpellActionCall(getRepeatingSpellRowId(eventInfo.sourceAttribute));
});

on('change:repeating_spells:spell-name change:repeating_spells:spell-copies change:repeating_spells:spell-slot change:repeating_spells:spell-innate remove:repeating_spells', function () {
    spellTotalCalculations();
});
