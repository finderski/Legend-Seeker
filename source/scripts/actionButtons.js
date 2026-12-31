const WEAPON_ATTACK_HISTORY_LIMIT = 10;

const WEAPON_ROW_SUFFIXES = [
    'weaponwhispercriticaldamage',
    'weaponcriticaldamage',
    'weaponwhisperdamage',
    'weapondamage',
    'weaponwhisperattack',
    'weaponattack',
    'weapon'
];

const getRepeatingRowId = sourceAttribute => {
    const prefix = 'repeating_weapons_';
    if (!sourceAttribute || !sourceAttribute.startsWith(prefix)) {
        return '';
    }

    const remainder = sourceAttribute.slice(prefix.length);
    const suffix = WEAPON_ROW_SUFFIXES.find(candidate => remainder.endsWith(`_${candidate}`));
    return suffix ? remainder.slice(0, -(`_${suffix}`).length) : '';
};

const toInt = value => parseInt(value, 10) || 0;

const parseSignedValue = value => {
    if (value === undefined || value === null) {
        return 0;
    }
    return parseInt(String(value).split(' ')[0], 10) || 0;
};

const ARMOR_CHECK_SKILLS = new Set([
    'acrobatics',
    'climb',
    'endurance',
    'initiative',
    'jump',
    'notice',
    'ride',
    'stealth',
    'swim',
    'tinkering'
]);

const ENCUMBRANCE_SKILLS = new Set([
    'acrobatics',
    'climb',
    'endurance',
    'initiative',
    'jump',
    'ride',
    'stealth',
    'swim'
]);

const buildStandardD20Template = ({ characterName, title, terms, whisper = false, tracker = false }) => {
    const whisperPrefix = whisper ? '/w gm ' : '';
    const trackerFlag = tracker ? ' &{tracker}' : '';
    return `${whisperPrefix}&{template:roll} {{customd20=1}} {{name=${characterName}}} {{title=${title}}} {{roll=[[${terms.join(' + ')}${trackerFlag}]]}} {{critical-success=[[0]]}} {{critical-failure=[[0]]}}`;
};

const syncStandardD20ActionCalls = () => {
    getAttrs(['character_name'], values => {
        const characterName = values.character_name || 'character_name';
        const setattrs = {};
        listOfSklls.forEach(skillName => {
            setattrs[`${skillName}_formula`] = `%{${characterName}|${skillName}_check}`;
        });
        coreAttributes.forEach(attributeName => {
            setattrs[`${attributeName}_check_formula`] = `%{${characterName}|${attributeName}_check}`;
        });
        setAttrs(setattrs, { silent: true });
    });
};

const finishStandardD20Roll = (results, criticalThreshold = 20, computedResults = {}) => {
    const d20ComputedResults = getD20ComputedResults(results.results.roll, criticalThreshold);
    Object.keys(computedResults).forEach(key => {
        d20ComputedResults[key] = computedResults[key];
    });
    finishRoll(results.rollId, d20ComputedResults);
};

const runSkillCheck = (skillName, whisper = false) => () => {
    const fields = [
        'character_name',
        'condition',
        'multi-action-penalty',
        'armor_check_penalty',
        'effective_check_penalty',
        ...getSkillCalculationFields(skillName)
    ];

    getAttrs(fields, values => {
        const terms = ['1d20cs20cf1'];
        if (ENCUMBRANCE_SKILLS.has(skillName)) {
            terms.push(`${toInt(values.effective_check_penalty)}[Armor/Encumbrance Check Penalty]`);
        } else if (ARMOR_CHECK_SKILLS.has(skillName)) {
            terms.push(`${toInt(values.armor_check_penalty)}[Armor Check Penalty]`);
        }
        const skillBonus = calculateSkillBonus(skillName, values);
        terms.push(`${toInt(values['multi-action-penalty'])}[^{multi-action-penalty}]`);
        terms.push(`${skillBonus}[^{skill-bonus}]`);
        terms.push(`${parseSignedValue(values.condition)}[Condition]`);
        terms.push('?{Additional Modifiers|0}[^{additional-modifiers}]');

        const rollTemplate = buildStandardD20Template({
            characterName: values.character_name || 'Character',
            title: `^{${skillName}}`,
            terms,
            whisper,
            tracker: skillName === 'initiative'
        });
        startRoll(rollTemplate, results => finishStandardD20Roll(results));
    });
};

const runAttributeCheck = (attributeName, whisper = false) => () => {
    const fields = [
        'character_name',
        'condition',
        'multi-action-penalty',
        'capped_dex_mod',
        'effective_check_penalty',
        `${attributeName}_modifier`
    ];

    getAttrs(fields, values => {
        const rawAttributeModifier = toInt(values[`${attributeName}_modifier`]);
        const parsedDexterityCap = parseInt(values.capped_dex_mod, 10);
        const attributeModifier = attributeName === 'dexterity'
            ? Math.min(rawAttributeModifier, isNaN(parsedDexterityCap) ? 1000 : parsedDexterityCap)
            : rawAttributeModifier;
        const terms = ['1d20cs20cf1'];
        if (attributeName === 'dexterity') {
            terms.push(`${toInt(values.effective_check_penalty)}[Armor/Encumbrance Check Penalty]`);
        }
        terms.push(
            `${toInt(values['multi-action-penalty'])}[^{multi-action-penalty}]`,
            `${attributeModifier}[^{attribute-modifier}]`,
            `${parseSignedValue(values.condition)}[Condition]`,
            '?{Additional Modifiers|0}[^{additional-modifiers}]'
        );
        const rollTemplate = buildStandardD20Template({
            characterName: values.character_name || 'Character',
            title: `^{${attributeName}}`,
            terms,
            whisper
        });
        startRoll(rollTemplate, results => finishStandardD20Roll(results));
    });
};

const explodeDiceExpression = expression =>
    String(expression || '').replace(/(\d+d\d+)/gi, '$1!');

const getWeaponActionName = (rowId, actionName) =>
    `repeating_weapons_${rowId}_${actionName}`;

const buildWeaponActionCall = (characterName, rowId, actionName) =>
    `%{${characterName}|${getWeaponActionName(rowId, actionName)}}`;

const getWeaponDamageModifierLabel = modifierName => {
    const labelMap = {
        strength_modifier: '^{strength-mod}',
        strength_modifier_x2: '^{strength-x2-mod}',
        dexterity_modifier: '^{dexterity-mod}',
        dexterity_modifier_x2: '^{dexterity-x2-mod}',
        constitution_modifier: '^{constitution-mod}',
        intelligence_modifier: '^{intelligence-mod}',
        wisdom_modifier: '^{wisdom-mod}',
        charisma_modifier: '^{charisma-mod}'
    };

    return labelMap[modifierName] || '^{attribute-modifier}';
};

const buildWeaponDamageButtons = (rowId, whisper = false) => {
    const damageAction = whisper ? 'weaponwhisperdamage' : 'weapondamage';
    const critDamageAction = whisper ? 'weaponwhispercriticaldamage' : 'weaponcriticaldamage';
    return `{{buttons=1}} {{damagebutton=[Normal Damage](~${getWeaponActionName(rowId, damageAction)})}} {{criticaldamagebutton=[Critical Damage](~${getWeaponActionName(rowId, critDamageAction)})}}`;
};

const parseAttackHistory = historyValue => {
    try {
        const parsed = JSON.parse(historyValue || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        log('Weapon Attack History Parse', `Unable to parse attack history: ${error.message}`, deltaColor);
        return [];
    }
};

const syncWeaponActionButtons = rowId => {
    if (!rowId) {
        return;
    }

    getAttrs(['character_name'], values => {
        const characterName = values.character_name || 'character_name';
        const setattrs = {};
        const attackActionCall = buildWeaponActionCall(characterName, rowId, 'weaponattack');
        setattrs[`repeating_weapons_${rowId}_weapon-attack-action-call`] = attackActionCall;
        setattrs[`repeating_weapons_${rowId}_weapon-whisper-attack-action-call`] = buildWeaponActionCall(characterName, rowId, 'weaponwhisperattack');
        setattrs[`repeating_weapons_${rowId}_attack_formula`] = attackActionCall;
        setattrs[`repeating_weapons_${rowId}_damage_button`] = buildWeaponDamageButtons(rowId);
        setattrs[`repeating_weapons_${rowId}_whisper_damage_button`] = buildWeaponDamageButtons(rowId, true);
        setAttrs(setattrs, { silent: true });
    });
};

const syncAllWeaponActionButtons = () => {
    getSectionIDs('repeating_weapons', ids => {
        ids.forEach(syncWeaponActionButtons);
    });
};

const getAttackStateForRoll = (values, rowId, originalRollId) => {
    const history = parseAttackHistory(values[`repeating_weapons_${rowId}_weapon-attack-history`]);
    const matchedRoll = originalRollId ? history.find(entry => entry.rollId === originalRollId) : null;

    return matchedRoll || {
        rollId: values[`repeating_weapons_${rowId}_weapon-last-attack-rollid`] || '',
        success: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-success`]),
        crit: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-crit`]),
        raises: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-raises`]),
        total: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-total`]),
        natural: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-natural`]),
        target: toInt(values[`repeating_weapons_${rowId}_weapon-last-attack-target`])
    };
};

const storeAttackState = (rowId, values, state) => {
    const historyField = `repeating_weapons_${rowId}_weapon-attack-history`;
    const history = parseAttackHistory(values[historyField]);
    const nextHistory = [
        state,
        ...history.filter(entry => entry && entry.rollId && entry.rollId !== state.rollId)
    ].slice(0, WEAPON_ATTACK_HISTORY_LIMIT);

    const setattrs = {};
    setattrs[historyField] = JSON.stringify(nextHistory);
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-rollid`] = state.rollId;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-success`] = state.success;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-crit`] = state.crit;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-raises`] = state.raises;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-total`] = state.total;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-natural`] = state.natural;
    setattrs[`repeating_weapons_${rowId}_weapon-last-attack-target`] = state.target;
    setAttrs(setattrs, { silent: true });
};

const runWeaponAttack = whisper => eventInfo => {
    const rowId = getRepeatingRowId(eventInfo.sourceAttribute);
    if (!rowId) {
        return;
    }

    syncWeaponActionButtons(rowId);

    const fields = [
        'character_name',
        'condition',
        `repeating_weapons_${rowId}_weapon`,
        `repeating_weapons_${rowId}_weapon-atk`,
        `repeating_weapons_${rowId}_weapon-crit`,
        `repeating_weapons_${rowId}_weapon-attack-history`,
    ];

    getAttrs(fields, values => {
        const characterName = values.character_name || 'Character';
        const weaponName = values[`repeating_weapons_${rowId}_weapon`] || 'Weapon';
        const attackBonus = toInt(values[`repeating_weapons_${rowId}_weapon-atk`]);
        const critThreshold = Math.max(2, toInt(values[`repeating_weapons_${rowId}_weapon-crit`]) || 20);
        const critPoint = critThreshold;
        const condition = parseSignedValue(values.condition);
        const whisperPrefix = whisper ? '/w gm ' : '';
        const damageButtons = buildWeaponDamageButtons(rowId, whisper);
        const rollTemplate = `${whisperPrefix}&{template:roll} {{customd20=1}} {{name=${characterName}}} {{title=${weaponName}}} {{roll=[[1d20cs>${critPoint}cf1 + ${attackBonus}[ATK] + ${condition}[Condition] + @{multi-action-penalty}[^{multi-action-penalty}] + ?{Additional Modifiers|0}[Modifier Pop-up]]]}} {{target=[[?{Target Defense Score|10}]]}} {{raises=[[0]]}} {{critical-success=[[0]]}} {{critical-failure=[[0]]}} ${damageButtons}`;

        startRoll(rollTemplate, results => {
            const d20State = getPrimaryD20State(results.results.roll, critThreshold);
            const naturalRoll = d20State.naturalRoll;
            const totalRoll = toInt(results.results.roll.result);
            const target = toInt(results.results.target.result);
            const isCriticalFailure = !!d20State.criticalFailure;
            const crit = d20State.criticalSuccess;
            const success = !isCriticalFailure && (crit || totalRoll >= target) ? 1 : 0;
            const raises = success ? Math.max(0, Math.floor((totalRoll - target) / 5)) : 0;

            storeAttackState(rowId, values, {
                rollId: results.rollId,
                crit,
                success,
                raises,
                total: totalRoll,
                natural: naturalRoll,
                target
            });

            const computedResults = getD20ComputedResults(results.results.roll, critThreshold);
            computedResults.raises = raises;
            finishRoll(results.rollId, computedResults);
        });
    });
};

const runWeaponDamage = ({ whisper = false, forceCrit = false } = {}) => eventInfo => {
    const rowId = getRepeatingRowId(eventInfo.sourceAttribute);
    if (!rowId) {
        return;
    }

    const fields = [
        'character_name',
        `repeating_weapons_${rowId}_weapon`,
        `repeating_weapons_${rowId}_weapon-damage-dice`,
        `repeating_weapons_${rowId}_weapon-half-level`,
        `repeating_weapons_${rowId}_weapon-damage-attribute-mod`,
        `repeating_weapons_${rowId}_damage-attribute-mod-value`,
        `repeating_weapons_${rowId}_weapon-damage-misc-mod`,
        `repeating_weapons_${rowId}_weapon-attack-history`,
        `repeating_weapons_${rowId}_weapon-last-attack-rollid`,
        `repeating_weapons_${rowId}_weapon-last-attack-success`,
        `repeating_weapons_${rowId}_weapon-last-attack-crit`,
        `repeating_weapons_${rowId}_weapon-last-attack-raises`,
        `repeating_weapons_${rowId}_weapon-last-attack-total`,
        `repeating_weapons_${rowId}_weapon-last-attack-natural`,
        `repeating_weapons_${rowId}_weapon-last-attack-target`,
        `repeating_weapons_${rowId}_weapon-double-crit`
    ];

    getAttrs(fields, values => {
        const attackState = getAttackStateForRoll(values, rowId, eventInfo.originalRollId);
        const crit = forceCrit || !!attackState.crit;
        const raises = Math.max(0, toInt(attackState.raises));
        const weaponName = values[`repeating_weapons_${rowId}_weapon`] || 'Weapon';
        const characterName = values.character_name || 'Character';
        const damageDice = values[`repeating_weapons_${rowId}_weapon-damage-dice`] || '';
        const damageAttributeModName = values[`repeating_weapons_${rowId}_weapon-damage-attribute-mod`] || 'Damage Attribute';
        const damageAttributeModValue = toInt(values[`repeating_weapons_${rowId}_damage-attribute-mod-value`]);
        const damageMiscMod = toInt(values[`repeating_weapons_${rowId}_weapon-damage-misc-mod`]);
        const halfLevel = toInt(values[`repeating_weapons_${rowId}_weapon-half-level`]);
        const doubleCrit = toInt(values[`repeating_weapons_${rowId}_weapon-double-crit`]);
        const whisperPrefix = whisper ? '/w gm ' : '';
        const rollTerms = [];

        if (checkDiceExpression(damageDice)) {
            rollTerms.push(`${crit ? explodeDiceExpression(damageDice) : damageDice} [Weapon Damage]`);
        }

        if (halfLevel) {
            rollTerms.push(`${halfLevel} [half-level]`);
        }
        if (damageAttributeModName && damageAttributeModName !== '0' && damageAttributeModName !== 'none') {
            rollTerms.push(`${damageAttributeModValue} [${getWeaponDamageModifierLabel(damageAttributeModName)}]`);
        }
        if (damageMiscMod) {
            rollTerms.push(`${damageMiscMod} [Misc Mod]`);
        }
        if (crit) {
            rollTerms.push('1d6! [Crit d6]');
        }
        if (crit && doubleCrit) {
            rollTerms.push('1d6! [Double Crit d6]');
        }
        if (raises > 0) {
            rollTerms.push(`${raises}d6${crit ? '!' : ''} [Additional d6s per raise]`);
        }

        //const rollFormula = rollTerms.length ? rollTerms.join(' + ') : '0';
        let rollFormula = rollTerms.length ? rollTerms.join(' + ') : '0';
        rollFormula += " + ?{Additional Damage Mod|0}[Additional Mod]";

        startRoll(
            `${whisperPrefix}&{template:roll} {{name=${characterName}}} {{title=${weaponName}}} {{weaponname=${weaponName}}} {{damageroll=yes}} {{critdamage=${crit ? 'yes' : ''}}} {{normaldamage=${crit ? '' : 'yes'}}} {{dmg=[[${rollFormula}]]}}`,
            results => finishRoll(results.rollId)
        );
    });
};

on('sheet:opened', syncAllWeaponActionButtons);
on('change:character_name', syncAllWeaponActionButtons);
on('sheet:opened', syncStandardD20ActionCalls);
on('change:character_name', syncStandardD20ActionCalls);
on('change:repeating_weapons:weapon', eventInfo => {
    syncWeaponActionButtons(getRepeatingRowId(eventInfo.sourceAttribute));
});

on('clicked:repeating_weapons:weaponattack', runWeaponAttack(false));
on('clicked:repeating_weapons:weaponwhisperattack', runWeaponAttack(true));
on('clicked:repeating_weapons:weapondamage', runWeaponDamage());
on('clicked:repeating_weapons:weaponcriticaldamage', runWeaponDamage({ forceCrit: true }));
on('clicked:repeating_weapons:weaponwhisperdamage', runWeaponDamage({ whisper: true }));
on('clicked:repeating_weapons:weaponwhispercriticaldamage', runWeaponDamage({ whisper: true, forceCrit: true }));

listOfSklls.forEach(skillName => {
    on(`clicked:${skillName}_check`, runSkillCheck(skillName));
    on(`clicked:whisper_${skillName}_check`, runSkillCheck(skillName, true));
});
on('clicked:initiative', runSkillCheck('initiative'));

coreAttributes.forEach(attributeName => {
    on(`clicked:${attributeName}_check`, runAttributeCheck(attributeName));
    on(`clicked:whisper_${attributeName}_check`, runAttributeCheck(attributeName, true));
});

// Second Wind
on('clicked:secondwind', function() {
    getAttrs(['character_name', 'constitution','stamina_max', 'stamina'], values => {
        const characterName = values.character_name || 'Character';
        const constitutionModifier = toInt(values.constitution);
        const staminaMax = toInt(values.stamina_max);
        const quarterStamina = Math.floor(staminaMax / 4);
        const staminaCurrent = toInt(values.stamina);
        let gain = Math.max(quarterStamina, constitutionModifier);
        log("Second Wind Activated", `Constitution Modifier: ${constitutionModifier}, Stamina Max: ${staminaMax} (max possible = ${quarterStamina}), Current Stamina: ${staminaCurrent}, Stamina Gain: ${gain}`, r20color);
        const gapToMax = staminaMax - staminaCurrent;
        if (gain > gapToMax) {
            gain = gapToMax;
        }
        const newCurrent = Math.min(staminaMax, staminaCurrent + gain);
        setAttrs({ stamina: newCurrent });
        const roll_result = `/w gm &{template:roll} {{name=${characterName}}} {{title=Second Wind}} {{secondwind=[[${gain}]]}}`;
        startRoll(roll_result, results => finishRoll(results.rollId));
    });
});

// Spending a Legendary Point
on('clicked:use-legendary-points', function(eventInfo) {
    getAttrs(['character_name', 'character_avatar', 'character_token', 'legendary_points', 'true-legend', 'level'], values => {
        log('Avatar info', values.character_avatar, derivedStatsColor);
        log('Token info', values.character_token, derivedStatsColor);
        const characterName = values.character_name || 'Character';
        const legendaryPoints = parseInt(values.legendary_points) || 0;
        const trueLegend = parseInt(values['true-legend']) || 0;
        const level = parseInt(values.level) || 1;
        let avatarURL = 'https://app.roll20.net/images/character.png';
        if (values.character_avatar) {
            avatarURL = values.character_avatar.split('?')[0]; // Remove any query parameters for Roll20 hosted images
        } else if (values.character_token) {
            avatarURL = values.character_token.split('?')[0]; // Remove any query parameters for Roll20 hosted images
        }
        let rollFormula = `&{template:emote} {{name=${characterName}}} `
        // rollFormula += `{{avatar=${avatarURL}}} `;
        rollFormula += `{{avatar=[${characterName}](${avatarURL})}} `;
        rollFormula += legendaryPoints > 0 ? `{{text=^{spends-alegendary-point-and-rolls}}} ` : '{{text=tries to spend a Legendary Point, but has none left...}} ';
        const numDice = level >= 15 ? 3 : level >= 8 ? 2 : 1;
        rollFormula += trueLegend ? `{{roll=[[${numDice}d8kh1]]}}` : `{{roll=[[${numDice}d6kh1]]}}`;
        log('Roll formula', rollFormula, derivedStatsColor);
        const noRollFormula = `! &{template:emote} {{pop-up=?{No Legendary Points Left Message|ok}}}`
        const roll_result = legendaryPoints > 0 ? rollFormula : noRollFormula;
        const newLegendaryPoints = legendaryPoints - 1;
        if(newLegendaryPoints >= 0) {
            setAttrs({ legendary_points: newLegendaryPoints });
        }
        // const roll_result = `/w gm &{template:roll} {{name=${characterName}}} {{title=Legendary Point Spent}} {{legendarypoint=1}} {{legendarypointsleft=${newLegendaryPoints}}}`;
        startRoll(roll_result, results => finishRoll(results.rollId));
    });
});

// Spending a Monster Legendary Point
on('clicked:use-monster-legendary-points', function(eventInfo) {
    getAttrs(['character_name', 'character_avatar', 'character_token', 'monster_legendary_points'], values => {
        log('Avatar info', values.character_avatar, derivedStatsColor);
        log('Token info', values.character_token, derivedStatsColor);
        const characterName = values.character_name || 'Character';
        const legendaryPoints = parseInt(values.monster_legendary_points) || 0;
        let avatarURL = 'https://app.roll20.net/images/character.png';
        if (values.character_avatar) {
            avatarURL = values.character_avatar.split('?')[0]; // Remove any query parameters for Roll20 hosted images
        } else if (values.character_token) {
            avatarURL = values.character_token.split('?')[0]; // Remove any query parameters for Roll20 hosted images
        }
        let rollFormula = `! &{template:emote} {{name=${characterName}}} `
        // rollFormula += `{{avatar=${avatarURL}}} `;
        //rollFormula += `{{avatar=[${characterName}](${avatarURL})}} `;
        rollFormula += legendaryPoints > 0 ? `{{text=^{spends-legendary-points}}} ` : '{{text=tries to spend a Legendary Point, but has none left...}} ';
        rollFormula += `{{MLPs=[[${legendaryPoints}]]}}{{spend=[[?{Number of Points to Spend|1}]]}} {{effect=[[?{Effect|Activate Legendary Ability,1|Boost Defense Score,2}]]}}`;
        log('Roll formula', rollFormula, derivedStatsColor);
        const noRollFormula = `! &{template:emote} {{pop-up=?{No Legendary Points Left Message|ok}}}`
        startRoll(rollFormula, (results) => {
            log("results", JSON.stringify(results), derivedStatsColor);
            let totalAvailableMLPs = results.results.MLPs.result || 0;
            let totalSpentMLPs = results.results.spend.result || 0;
            let effectChoice = results.results.effect.result || 0;
            if (totalSpentMLPs > totalAvailableMLPs) {
                log("Not enough Legendary Points", `Tried to spend ${totalSpentMLPs} Legendary Points, but only had ${totalAvailableMLPs} available.`, derivedStatsColor);
                const noRollFormula = `! &{template:emote} {{pop-up=?{Not Enough Legendary Points Message|ok}}}`
                startRoll(noRollFormula, (noActionResults) => {
                    finishRoll(noActionResults.rollId)
                });
                return;
            }
            else {
                log("Spending Legendary Points", `Spending ${totalSpentMLPs} Legendary Points, ${totalAvailableMLPs - totalSpentMLPs} remaining.`, derivedStatsColor);
                // {{effect=?{Effect|Activate Legendary Ability|Boost Defense Score}}}
                let newRollFormula = `&{template:emote} {{name=${characterName}}} {{avatar=[${characterName}](${avatarURL})}} {{text=^{spends-monstrous-legendary-points-${effectChoice}}}}`;
                startRoll(newRollFormula, (mlpResults) => {
                    finishRoll(mlpResults.rollId)
                });
            }
            const newLegendaryPoints = totalAvailableMLPs - totalSpentMLPs;
            setAttrs({ monster_legendary_points: newLegendaryPoints });
            finishRoll(results.rollId)
        });
    });
});

function restoreConditionTrack() {
    getAttrs(conditionTracking, function(value) {
        const condition = value.condition;
        const setattrs = {};
        if (condition === "0 [Normal]") {
            // no condition to restore
            log("Condition","No condition to heal","darkgreen");
        }
        else {
            const currentIndex = conditionTrack.findIndex(entry => entry[0] === condition);
            if(currentIndex === -1) {
                log("Condition",`Unknown Condition: ${condition}`, "darkgreen");
                return;
            }
            
            let recoveredCondition = condition;
            for (let i = currentIndex; i >= 0; i--) {
                const [conditionValue, persistentAttr] = conditionTrack[i];
                recoveredCondition = conditionValue;
                if (persistentAttr && parseInt(value[persistentAttr], 10) < 0) {
                    break;
                }
            } 

            if (recoveredCondition !== condition) {
                setattrs['condition'] = recoveredCondition;
            setattrs['condition_selected'] = recoveredCondition;
            setAttrs(setattrs);
            }
        }
    });
}

//Short Rest and Long Rest Buttons
on('clicked:short_rest', function() {
    //level only = PC (or PC type character)
    //Level with minion_level and/or monster_level = Monster/NPC
    getAttrs(elementsOfRest, function(value){
        const isPC = (parseInt(value.current_character_type, 10) || 1) === 1;
        const monsterType = value.monster_type;
        const level = parseInt(value.level, 10) || 0;
        const minionLevel = parseInt(value.minion_level, 10) || 0;
        const monsterLevel = parseInt(value.monster_level, 10) || 0;
        // let condition = value.condition;
        let stamina = parseInt(value.stamina, 10) || 0;
        let hitpoints = parseInt(value.hitpoints, 10) || 0;
        const maxHP = parseInt(value.hitpoints_max, 10) || 0;
        const maxSP = parseInt(value.stamina_max, 10) || 0;
        const conScore = parseInt(value.constitution, 10) || 0;
        const adjConScore = parseInt(value.constitution_adjusted, 10) || 0;
        const strScore = parseInt(value.strength, 10) || 0;
        const adjStrScore = parseInt(value.strength_adjusted, 10) || 0;
        
        //For Stamina Points
        /*
        const quarterMaxSP = Math.floor(maxSP/4);
        const quarterMaxHP = Math.floor(maxHP/4);
        const conScoreSP = Math.floor(conScore/2);
        const adjConScoreSP = Math.floor(adjConScore/2);
        const strScoreSP = Math.floor(strScore/2);
        const adjStrScoreSP = Math.floor(adjStrScore/2);
        */

        const setattrs = {};
        // Determine which ability score to use
        const recoveryScore = isPC ? conScore :
            (conScore === 0 ? adjStrScore : adjConScore);

        // Determine which resource to restore
        const usesStamina = isPC || level > 0;
        const currentPoints = usesStamina ? stamina : hitpoints;
        const maxPoints = usesStamina ? maxSP : maxHP;
        const recoveryAttr = usesStamina ? 'stamina' : 'hitpoints';

        // Calculate recovery
        const quarterMax = Math.floor(maxPoints / 4);
        const halfScore = Math.floor(recoveryScore / 2);
        const recoveryPoints = Math.max(quarterMax, halfScore);

        // Restore points
        setattrs[recoveryAttr] = Math.min(maxPoints, currentPoints + recoveryPoints);

        /*if (isPC) {
            //restore stamina points
            setattrs['stamina'] = Math.min(maxSP, stamina + Math.max(quarterMaxSP, conScoreSP));
        }
        else if (level > 0) {
            //Monster which will have Stamina Points and may have a modified Constitution
            setattrs['stamina'] = conScore === 0 ?
                Math.min(maxSP, stamina + Math.max(quarterMaxSP, adjStrScoreSP)) :
                Math.min(maxSP, stamina + Math.max(quarterMaxSP, adjConScoreSP));
        }
        else {
            //restore hit points instead
            setattrs['hitpoints'] = conScore === 0 ? 
                Math.min(maxHP, hitpoints + Math.max(quarterMaxHP, adjStrScoreSP)) :
                Math.min(maxHP, hitpoints + Math.max(quarterMaxHP, adjConScoreSP));
        }
        */

        // Condition Healing
        /*
        if (condition === "0 [Normal]") {
            // no condition to restore
            log("Condition","No condition to heal","darkgreen");
        }
        else {
            const currentIndex = conditionTrack.findIndex(entry => entry[0] === condition);
            let recoveredCondition = condition;
            for (let i = currentIndex; i >= 0; i--) {
                const [conditionValue, persistentAttr] = conditionTrack[i];
                recoveredCondition = conditionValue;
                if (persistentAttr && parseInt(value[persistentAttr], 10) < 0) {
                    break;
                }
            }
            setattrs['condition'] = recoveredCondition;
            setattrs['condition_selected'] = recoveredCondition;
        }
        */

        //call spell slot restoration function (found in spells.js)
        restoreConditionTrack();
        restoreSpellSlots('short');

        setAttrs(setattrs);
    })
});

on('clicked:long_rest', function() {
    getAttrs(elementsOfRest, function(value){
        const isPC = (parseInt(value.current_character_type, 10) || 1) === 1;
        const level = parseInt(value.level, 10) || 0;
        const minionLevel = parseInt(value.minion_level, 10) || 0;
        const monsterLevel = parseInt(value.monster_level, 10) || 0;
        const hitpoints = parseInt(value.hitpoints, 10) || 0;
        const maxHP = parseInt(value.hitpoints_max, 10) || 0;
        const stamina = parseInt(value.stamina, 10) || 0;
        const maxSP = parseInt(value.stamina_max, 10) || 0;
        const conScore = parseInt(value.constitution, 10) || 0;
        const adjConScore = parseInt(value.constitution_adjusted, 10) || 0;
        const adjStrScore = parseInt(value.strength_adjusted, 10) || 0;

        const setattrs = {};
        //Restore Condition
        restoreConditionTrack();
        //Restore Spells
        restoreSpellSlots('long');
        //Restore SP to Maximum
        const usesStamina = isPC || level > 0;

        if (usesStamina && stamina !== maxSP) {
            setattrs['stamina'] = maxSP;
        }
        //Restore HP
        if(hitpoints < maxHP) {
            const recoveryScore = conScore === 0 ? adjStrScore : adjConScore;
            const hpRecovery = isPC ? level :
                 usesStamina ? level + minionLevel + monsterLevel : 
                 Math.max(recoveryScore, Math.floor(maxHP * .25));

            setattrs['hitpoints'] = Math.min(maxHP, hitpoints + hpRecovery);
        }
        if (Object.keys(setattrs).length > 0) {
            setAttrs(setattrs);
        }
    });
});

on('clicked:new-round', function() {
    restoreSpellSlots('tier0');
    setAttrs({"multi-action-penalty": 0});
});