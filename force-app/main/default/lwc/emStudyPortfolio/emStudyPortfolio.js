import { LightningElement, api, wire } from 'lwc';
import { gql, graphql, refreshGraphQL } from 'lightning/uiGraphQLApi';
import { updateRecord } from 'lightning/uiRecordApi';
import { studyUrl } from 'c/emSiteUrls';
import EmStudyTeamModal from 'c/emStudyTeamModal';

/**
 * Study portfolio — Abbey's "at a glance" weekly view (Show & Tell #3, 2026-09-03: "I don't want to go into
 * every study individually"). Sits on the Study Onboarding home page (LEX) and in the portal (emPortalStudyPortfolio).
 * Full redesign (client mockup, 2026-11-18): header gains a Status pill, Extension study/Parent study, Priority
 * toggle and FPI; a 7-pill Timeline row replaces the old header stats; Finance becomes an 8-stage "pick any"
 * CTA picklist; Activation Letter + Internal Greenlight merge into one box; a Site Readiness block (5 checkboxes)
 * sits under the workstreams; tabs become 3-way (Onboarding+On Hold / Active / Completed & canceled) driven by
 * the new EM_Study_Status__c field, replacing the old Onboarding_Status__c / EM_Status_Override__c pair, which
 * this component no longer reads at all - neither is shown anywhere in the new design. Study Team (multi-person
 * per role, 4 groups) was rebuilt in the prior pass and is unchanged here.
 * GraphQL in user context, no Apex; writes go through lightning/uiRecordApi + refreshGraphQL.
 */
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtShort = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${MONTHS_SHORT[+m - 1]} ${+d}`; };
const fmtLong = (iso) => { if (!iso) return ''; const [y] = iso.split('-'); return `${fmtShort(iso)}, ${y}`; };
const fmtDateTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const h = d.getHours(); const h12 = h % 12 || 12; const ampm = h < 12 ? 'AM' : 'PM';
    const mins = String(d.getMinutes()).padStart(2, '0');
    return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${h12}:${mins} ${ampm}`;
};
const DAY_MS = 86400000;
const daysBetween = (fromIso, toIso) => Math.round((new Date(`${toIso}T00:00:00Z`) - new Date(`${fromIso}T00:00:00Z`)) / DAY_MS);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ALL_LOCATIONS = '__all__';
const NO_SITE = '__none__';
const LOCATION_KEY = 'emStudyPortfolio.location';
// 'Manhattan (UWS)' and the study picklist's 'Manhattan' are the same place
const locationName = (name) => (name || '').replace(/^Equity Medical - /, '').replace(/\s*\(.*\)\s*$/, '').trim();
const phaseBadge = (v) => { if (!v) return null; const m = /\d+/.exec(v); return m ? `Ph${m[0]}` : v; };

// first name on the field (free-text, comma-separated for multi-person fields) → up to 2 initials for the avatar badge
const initials = (name) => {
    if (!name) return '';
    const first = name.split(',')[0].trim();
    const words = first.split(/\s+/).filter(w => w && w.replace(/\./g, '').toLowerCase() !== 'dr');
    return words.slice(0, 2).map(w => w[0].toUpperCase()).join('');
};

// Header status pill (client mockup 2026-11-18). Set directly - not derived from Internal Greenlight or
// anything else. Deliberately separate from the old EM_Status_Override__c / EM_Overall_Status__c pair,
// which this dashboard no longer reads.
const STATUS_CLASS = { Onboarding: 'onboarding', 'On Hold': 'onhold', Active: 'active', Completed: 'completed', Canceled: 'canceled' };

// Default status-pill wording per tier for the plain checkbox-list workstreams (SSU/IRB/eSource/SIV).
const TIER_LABELS = { done: 'Complete', active: 'In Progress', todo: 'Not Started' };

// The checkbox-list onboarding workstream fields (SSU/IRB/eSource/SIV - forward-only, earlier values disable
// once a later one is set). Finance is handled separately below (8-stage, pick-any, no disabling) and
// Activation Letter + Internal Greenlight are merged into their own box, not rendered through this list.
const MILESTONE_FIELDS = [
    { key: 'ssu', label: 'SSU Packet', field: 'SSU_Packet_Milestone_Status__c', dateField: 'SSU_Packet_Milestone_Status_Date__c',
        values: ['Awaiting SSU Packet', 'SSU Packet in Queue', 'SSU Packet Submitted'] },
    { key: 'irb', label: 'IRB', field: 'IRB_Milestone_Status__c', dateField: 'IRB_Milestone_Status_Date__c',
        values: ['IRB - Awaiting ICF', 'IRB - ICF with EM', 'IRB - ICF with Sponsor', 'IRB - Submitted', 'IRB - Approved'] },
    { key: 'esource', label: 'eSource', field: 'eSource_Milestone_Status__c', dateField: 'eSource_Milestone_Status_Date__c',
        values: ['eSource - Awaiting Docs', 'eSource - In Process', 'eSource - CRC Review', 'eSource - Budget Build', 'eSource - Greenlight'] },
    { key: 'siv', label: 'SIV', field: 'SIV_Milestone_Status__c', dateField: 'SIV_Milestone_Status_Date__c',
        values: ['Not Scheduled', 'Scheduling in Process', 'Scheduled', 'Occurred'] }
];
// field API name -> its paired *_Status_Date__c, so the checkbox handler can stamp/clear it directly
// instead of relying on the EM_Milestone_Status_Stamp flow (being retired - this is the only place that
// writes these fields, see MILESTONE_FIELDS/FINANCE_FIELD usage check, 2026-11-23).
const DATE_FIELD_BY_STATUS_FIELD = Object.fromEntries(MILESTONE_FIELDS.map(m => [m.field, m.dateField]));

// Finance (client mockup 2026-11-18): 8-stage CTA picklist, "pick any" - unlike the fields above, every stage
// stays selectable (no forward-only disabling) because the client can move it back as well as forward.
const FINANCE_FIELD = {
    key: 'finance', label: 'Finance', field: 'Finance_Milestone_Status__c', dateField: 'Finance_Milestone_Status_Date__c',
    values: ['No template(s)', 'Finance Review', 'Sponsor Review', 'Leadership Review', 'ICF Information Submitted', 'CTA Budget Final', 'Routing for Signatures', 'Fully Executed'],
    statusLines: {
        'No template(s)': 'Waiting on CTA template', 'Finance Review': 'With EM finance', 'Sponsor Review': 'With sponsor',
        'Leadership Review': 'With leadership', 'ICF Information Submitted': 'ICF info submitted', 'CTA Budget Final': 'Budget final',
        'Routing for Signatures': 'Routing for signatures', 'Fully Executed': 'Fully executed'
    }
};
DATE_FIELD_BY_STATUS_FIELD[FINANCE_FIELD.field] = FINANCE_FIELD.dateField;

// Site Readiness (client mockup 2026-11-18): 5 checkboxes. "Vendor access" reuses the pre-existing
// Access_to_Portals__c field (it was an unused orphan with matching meaning) rather than a new field.
// Spanish ICF is really a 3-value picklist (Ready / Not Ready / Not Needed) but this UI only toggles
// Ready <-> Not Ready; "Not Needed" can only be set elsewhere today and still displays correctly here.
const SITE_READINESS_FIELDS = [
    { key: 'vendor', label: 'Vendor access (all staff)', field: 'Access_to_Portals__c' },
    { key: 'trainings', label: 'Trainings complete (all staff)', field: 'All_Staff_Trainings_Complete__c' },
    { key: 'screening', label: 'Screening / lab kits', field: 'Screening_Lab_Kits_Ready__c', countField: 'Screening_Kits_On_Site__c', countLabel: '# of screening kits' },
    { key: 'equipment', label: 'Equipment', field: 'Equipment_Ready__c' },
    { key: 'spanish', label: 'Spanish ICF', field: 'Spanish_ICF_Status__c', picklist3: true, readyValue: 'Ready', notNeededValue: 'Not Needed' }
];

// Study Team grid (client mockup 2026-11-18): 4 groups, multi-person roles get an avatar-chip list plus
// "+ Add"; single-person roles keep one name. Sub-Investigators and Unblinded Staff move off the old
// free-text CareProgram fields (EM_Sub_I__c / EM_Unblinded_CRCs__c) onto proper CareProgramTeamMember rows
// (Sub-Investigator / Unblinded CRC) - the old free-text values are NOT auto-migrated here (matching a
// comma-separated name to a Contact would be a guess), so those two roles start empty on existing studies
// until re-added through the modal.
const TEAM_GROUPS = [
    { key: 'investigators', label: 'Investigators', roles: [
        { key: 'pi', label: 'Principal Investigators', role: 'Principal Investigator', multi: true },
        { key: 'subi', label: 'Sub-Investigators', role: 'Sub-Investigator', multi: true }
    ] },
    { key: 'startup', label: 'Startup', roles: [
        { key: 'site', label: 'Site Lead', role: 'Site Lead', multi: false },
        { key: 'ssu', label: 'SSU', role: 'SSU Owner', multi: false },
        { key: 'reg', label: 'Regulatory', role: 'Regulatory Lead', multi: false },
        { key: 'fin', label: 'Finance', role: 'Contracts / Finance', multi: false },
        { key: 'esrc', label: 'eSource', role: 'CRIO / eSource', multi: false }
    ] },
    { key: 'blinded', label: 'Blinded team', roles: [
        { key: 'crc', label: 'Lead CRC', role: 'Primary CRC', multi: false },
        { key: 'blindedstaff', label: 'Blinded Study Staff', role: 'Blinded Study Staff', multi: true },
        { key: 'blindedraters', label: 'Blinded Raters', role: 'Blinded Rater', multi: true }
    ] },
    { key: 'unblinded', label: 'Unblinded team', roles: [
        { key: 'unblindedraters', label: 'Unblinded Raters', role: 'Unblinded Rater', multi: true },
        { key: 'unblindedstaff', label: 'Unblinded Staff (IP Handling)', role: 'Unblinded CRC', multi: true }
    ] }
];

// Sort menu (client mockup 2026-11-18): dropped "At risk first" - At_Risk__c isn't used anywhere in the new
// design (nothing maintains it any more since the Task-driven automation was deactivated).
const SORTS = [
    { value: 'greenlight', label: 'Est. internal greenlight (soonest)' },
    { value: 'priority', label: 'Priority' },
    { value: 'siv', label: 'SIV date' },
    { value: 'awarded', label: 'Days since award' },
    { value: 'sponsor', label: 'Sponsor (A–Z)' }
];

export default class EmStudyPortfolio extends LightningElement {
    @api title = 'Study Onboarding';
    @api subtitle = 'Where every study stands in each onboarding workstream.';
    variables = { first: 200 };
    rows = [];
    loaded = false;
    gqlErrors;
    tab = 'onboarding';
    sortBy = 'greenlight';
    search = '';
    location = ALL_LOCATIONS;
    siteLocations = {}; // CareProgramId -> Set of location names
    team = {}; // CareProgramId -> { role: [names] }
    saveError = '';
    todayIso = new Date().toISOString().slice(0, 10);
    wiredPortfolio; // full wired value, kept so a save can refreshGraphQL() this query
    editingFpi = {}; // CareProgramId -> true while that row's FPI date is being edited

    queryDoc = gql`
        query portfolio($first: Int) {
            uiapi { query { CareProgram(first: $first, orderBy: { Name: { order: ASC } }) { edges { node {
                Id Name { value } Protocol_Number__c { value } Condition__c { value displayValue } Phase__c { value displayValue }
                Sponsor { Name { value } }
                LastModifiedDate { value }
                EM_Study_Status__c { value displayValue } Priority__c { value }
                Extension_Study__c { value } Parent_Study__c { value } Parent_Study__r { Name { value } }
                EM_Site_Progress_Notes__c { value } EM_PI__c { value } EM_Site_Location__c { value }
                Study_Awarded_Date__c { value } EM_Selection_Letter_Received_Date__c { value }
                FPI_Date__c { value }
                Internal_Greenlight__c { value } Internal_Greenlight_Date__c { value }
                SSU_Packet_Milestone_Status__c { value } SSU_Packet_Milestone_Status_Date__c { value }
                Finance_Milestone_Status__c { value } Finance_Milestone_Status_Date__c { value }
                IRB_Milestone_Status__c { value } IRB_Milestone_Status_Date__c { value }
                eSource_Milestone_Status__c { value } eSource_Milestone_Status_Date__c { value }
                SIV_Milestone_Status__c { value } SIV_Milestone_Status_Date__c { value } SIV_Scheduled_Date__c { value }
                Activation_Letter_Milestone_Status__c { value } Activation_Letter_Milestone_Status_Date__c { value }
                Access_to_Portals__c { value } All_Staff_Trainings_Complete__c { value }
                Screening_Lab_Kits_Ready__c { value } Screening_Kits_On_Site__c { value }
                Equipment_Ready__c { value } Spanish_ICF_Status__c { value }
            } } } } }
        }`;

    siteQueryDoc = gql`
        query portfolioSites($first: Int) {
            uiapi { query { CareProgramSite(first: $first) { edges { node {
                Id CareProgramId { value } EM_Site__c { value }
            } } } } }
        }`;
    siteVariables = { first: 500 };

    teamQueryDoc = gql`
        query portfolioTeam($first: Int) {
            uiapi { query { CareProgramTeamMember(first: $first) { edges { node {
                CareProgramId { value } Role { value } Contact__r { Name { value } } User { Name { value } } Account { Name { value } }
            } } } } }
        }`;
    teamVariables = { first: 2000 };

    connectedCallback() {
        try { this.location = window.localStorage.getItem(LOCATION_KEY) || ALL_LOCATIONS; } catch (e) { this.location = ALL_LOCATIONS; }
    }

    @wire(graphql, { query: '$siteQueryDoc', variables: '$siteVariables' })
    wiredSites({ data }) {
        // no access to site rows = no location data; the board still works, filtering falls back to the study's Site Location
        if (data) {
            const map = {};
            (data.uiapi.query.CareProgramSite.edges || []).forEach(({ node }) => {
                const study = node.CareProgramId && node.CareProgramId.value;
                const loc = locationName(node.EM_Site__c && node.EM_Site__c.value);
                if (study && loc) (map[study] = map[study] || new Set()).add(loc);
            });
            this.siteLocations = map;
        }
    }

    @wire(graphql, { query: '$teamQueryDoc', variables: '$teamVariables' })
    wiredTeam(result) {
        this.wiredTeamResult = result; // kept so the Study Team modal's save can refreshGraphQL() this query
        const { data } = result;
        // no access to team rows = Study Team grid shows "Not assigned" / no chips everywhere; the board still works
        if (data) {
            const map = {};
            (data.uiapi.query.CareProgramTeamMember.edges || []).forEach(({ node }) => {
                const study = node.CareProgramId && node.CareProgramId.value;
                const role = node.Role && node.Role.value;
                // Client request 2026-11-03: team members are identified by a Contact, not a User - Contact__r is now
                // authoritative; User/Account are legacy fallbacks for rows that still predate the Contact field.
                const name = (node.Contact__r && node.Contact__r.Name && node.Contact__r.Name.value)
                    || (node.User && node.User.Name && node.User.Name.value)
                    || (node.Account && node.Account.Name && node.Account.Name.value);
                if (!study || !role || !name) return;
                // Multi-person roles: more than one CareProgramTeamMember row can share a study+role, so this
                // collects every name instead of the old single-value overwrite.
                const byRole = (map[study] = map[study] || {});
                (byRole[role] = byRole[role] || []).push(name);
            });
            this.team = map;
        }
    }

    @wire(graphql, { query: '$queryDoc', variables: '$variables' })
    wired(result) {
        this.wiredPortfolio = result;
        const { data, errors } = result;
        this.gqlErrors = errors;
        if (data) {
            // Client mockup 2026-11-18: Completed & canceled studies get their own tab instead of dropping off
            // the board entirely - nothing is filtered out here any more.
            this.rows = (data.uiapi.query.CareProgram.edges || []).map(({ node }) => this.toRow(node));
            this.loaded = true;
        }
    }

    toRow(n) {
        const r = {}; const label = {};
        Object.keys(n).forEach(k => {
            const x = n[k];
            if (x && typeof x === 'object' && 'value' in x) { r[k] = x.value; label[k] = x.displayValue || x.value; } else r[k] = x;
        });
        const sponsor = n.Sponsor && n.Sponsor.Name ? n.Sponsor.Name.value : null;
        const awarded = r.Study_Awarded_Date__c;
        const studyStatus = r.EM_Study_Status__c || 'Onboarding';
        const bucket = (studyStatus === 'Onboarding' || studyStatus === 'On Hold') ? 'onboarding'
            : studyStatus === 'Active' ? 'active' : 'completed';
        const lastModIso = (r.LastModifiedDate || '').slice(0, 10);
        const updatedDays = lastModIso ? daysBetween(lastModIso, this.todayIso) : null;
        const notes = (r.EM_Site_Progress_Notes__c || '').trim();
        return {
            id: n.Id, name: r.Name, url: studyUrl(n.Id), values: r, labels: label,
            sponsor: sponsor || r.Name, protocol: r.Protocol_Number__c || 'No protocol',
            condition: label.Condition__c || 'Indication not set', phase: phaseBadge(r.Phase__c), phaseLabel: label.Phase__c || null,
            studyStatus, statusClass: 'emsp-status emsp-status-' + (STATUS_CLASS[studyStatus] || 'onboarding'), bucket,
            parentStudyName: n.Parent_Study__r && n.Parent_Study__r.Name ? n.Parent_Study__r.Name.value : null,
            awardedDate: awarded, awardedLabel: awarded ? fmtLong(awarded) : null,
            awardedDaysAgo: awarded ? daysBetween(awarded, this.todayIso) : null,
            greenlit: r.Internal_Greenlight__c === true, greenlightDate: r.Internal_Greenlight_Date__c,
            updatedDays, updatedStale: updatedDays !== null && updatedDays > 7,
            notes, hasNotes: !!notes,
            studyLocation: locationName(r.EM_Site_Location__c),
            haystack: `${r.Name} ${r.Protocol_Number__c} ${label.Condition__c} ${sponsor || ''} ${notes}`.toLowerCase()
        };
    }

    // One entry per checkbox-list workstream field (SSU/IRB/eSource/SIV). currentIdx drives both the
    // step-tracker's circle states/connector colors and the tier (todo/active/done).
    // -1 = nothing picked yet (true for every pre-existing CareProgram; Salesforce's picklist `default` never
    // backfills rows that already existed when the field was added).
    milestoneState(row) {
        const r = row.values;
        return MILESTONE_FIELDS.map(m => {
            const value = r[m.field];
            const currentIdx = value ? m.values.indexOf(value) : -1;
            const tier = currentIdx < 0 ? null : currentIdx === m.values.length - 1 ? 'done' : currentIdx === 0 ? 'todo' : 'active';
            return { m, currentIdx, length: m.values.length, tier, dateIso: r[m.dateField] };
        });
    }

    // One bordered box per checkbox-list workstream - current value checked and dated. Client ask
    // 2026-11-18: every value stays freely selectable/deselectable (like Finance), reversing the earlier
    // 2026-11-04 forward-only-disable behavior.
    workstreamColumns(row) {
        return this.milestoneState(row).map(s => {
            const { m, currentIdx, length, tier, dateIso } = s;
            const labels = Object.assign({}, TIER_LABELS, m.tierLabels);
            const items = m.values.map((v, idx) => {
                const checked = idx === currentIdx;
                const prefix = `${m.label} - `;
                const displayValue = v.startsWith(prefix) ? v.slice(prefix.length) : v;
                return {
                    key: v, value: v, displayValue, checked,
                    disabled: false,
                    rowClass: 'emsp-ms-row' + (checked ? ` emsp-ms-${tier}` : ''),
                    dateLine: checked && dateIso ? fmtDateTime(dateIso) : ''
                };
            });
            const headerRight = length > 2 ? `${Math.max(currentIdx + 1, 0)}/${length}` : (tier ? labels[tier] : 'Not Started');
            return {
                key: m.key, label: m.label, field: m.field, items, headerRight,
                barClass: 'emsp-wk-bar emsp-wk-bar-' + (tier || 'todo')
            };
        });
    }

    // Finance: 8-stage "pick any" CTA radio list - every stage stays selectable, no forward-only disabling,
    // plus the client's status-line wording and a lock note (signed date/budget live on the study record).
    financeColumn(row) {
        const r = row.values;
        const value = r[FINANCE_FIELD.field];
        const currentIdx = value ? FINANCE_FIELD.values.indexOf(value) : -1;
        const dateIso = r[FINANCE_FIELD.dateField];
        const radioName = 'finance-' + row.id;
        const items = FINANCE_FIELD.values.map((v, idx) => ({
            key: v, value: v, displayValue: v, checked: idx === currentIdx, disabled: false,
            rowClass: 'emsp-ms-row' + (idx === currentIdx ? ' emsp-ms-active-radio' : ''),
            dateLine: idx === currentIdx && dateIso ? fmtDateTime(dateIso) : ''
        }));
        const statusText = value ? FINANCE_FIELD.statusLines[value] : 'Waiting on CTA template';
        const days = dateIso ? daysBetween(dateIso.slice(0, 10), this.todayIso) : null;
        const statusClass = value === 'Fully Executed' ? 'emsp-fin-done' : value === 'Sponsor Review' ? 'emsp-fin-amber' : 'emsp-fin-blue';
        return {
            key: FINANCE_FIELD.key, label: FINANCE_FIELD.label, field: FINANCE_FIELD.field, radioName, items,
            statusText: days !== null ? `Finance status: ${statusText} · ${days} days` : `Finance status: ${statusText}`,
            statusClass
        };
    }

    // Activation Letter + Internal Greenlight merged into one box (client mockup 2026-11-18): two lines
    // instead of two separate checklist boxes.
    activationGreenlight(row) {
        const r = row.values;
        const received = r.Activation_Letter_Milestone_Status__c === 'Yes';
        const letterDate = r.Activation_Letter_Milestone_Status_Date__c;
        const greenlit = r.Internal_Greenlight__c === true;
        const count = (received ? 1 : 0) + (greenlit ? 1 : 0);
        return {
            count,
            letterText: received ? `Received ${fmtShort(letterDate)}` : 'Not received',
            letterClass: received ? 'emsp-ag-done' : 'emsp-ag-pending',
            greenlightText: greenlit ? `Greenlit ${fmtShort(row.greenlightDate)}` : 'Pending',
            greenlightClass: greenlit ? 'emsp-ag-done' : 'emsp-ag-pending'
        };
    }

    // Site Readiness (client mockup 2026-11-18): 5 checkboxes + a "X of 5 ready" badge.
    siteReadinessItems(row) {
        const r = row.values;
        return SITE_READINESS_FIELDS.map(f => {
            const ready = f.picklist3 ? (r[f.field] === f.readyValue || r[f.field] === f.notNeededValue) : r[f.field] === true;
            const count = f.countField ? r[f.countField] : null;
            return {
                key: f.key, label: f.label, ready, field: f.field, picklist3: !!f.picklist3,
                hasCount: !!f.countField, countLabel: f.countLabel, countValue: count,
                countClass: 'emsp-sr-countchip' + ((count === 0 || count === null || count === undefined) ? ' emsp-sr-count-zero' : '')
            };
        });
    }
    siteReadinessSummary(items) {
        const ready = items.filter(i => i.ready).length;
        const total = items.length;
        const pct = total ? Math.round((ready / total) * 100) : 0;
        const badge = ready === total ? { text: '✓ Site ready', cls: 'emsp-sr-badge emsp-sr-ready' }
            : ready === 0 ? { text: 'Not started', cls: 'emsp-sr-badge emsp-sr-notstarted' }
            : { text: 'In progress', cls: 'emsp-sr-badge emsp-sr-inprogress' };
        return { ready, total, pct, badge, barStyle: `width: ${pct}%` };
    }

    // 7-pill Timeline (client mockup 2026-11-18). green = done, white = upcoming target, red = target passed
    // and not done, grey dashed = no date at all. CTA executed / IRB approved reuse the Finance/IRB fields'
    // own stamped date (EM_Milestone_Status_Stamp) but only show it once that workstream is actually at its
    // final value - an intermediate stage's stamped date is never shown as if the milestone were done.
    timelineNode(label, dateIso, isDone, targetIso) {
        if (isDone && dateIso) return { key: label, label, text: fmtShort(dateIso), cls: 'emtl-node emtl-done' };
        if (targetIso) {
            const overdue = targetIso < this.todayIso;
            return { key: label, label, text: (overdue ? '' : 'target ') + fmtShort(targetIso), cls: 'emtl-node ' + (overdue ? 'emtl-overdue' : 'emtl-upcoming') };
        }
        return { key: label, label, text: 'Not set', cls: 'emtl-node emtl-nodate' };
    }
    timeline(row) {
        const r = row.values;
        const glDate = r.Internal_Greenlight_Date__c;
        const ctaTarget = glDate ? addDays(glDate, -30) : null;
        const irbTarget = glDate ? addDays(glDate, -21) : null;
        const fpiLabel = r.Extension_Study__c ? 'Anticipated FPI' : 'FPI';
        return [
            this.timelineNode('Award', r.Study_Awarded_Date__c, !!r.Study_Awarded_Date__c, null),
            this.timelineNode('Site acceptance', r.EM_Selection_Letter_Received_Date__c, !!r.EM_Selection_Letter_Received_Date__c, null),
            this.timelineNode('CTA executed', r.Finance_Milestone_Status_Date__c, r.Finance_Milestone_Status__c === 'Fully Executed', ctaTarget),
            this.timelineNode('IRB approved', r.IRB_Milestone_Status_Date__c, r.IRB_Milestone_Status__c === 'IRB - Approved', irbTarget),
            this.timelineNode('SIV', r.SIV_Milestone_Status_Date__c, r.SIV_Milestone_Status__c === 'Occurred', null),
            this.timelineNode('Greenlight', glDate, r.Internal_Greenlight__c === true, glDate),
            this.timelineNode(fpiLabel, r.FPI_Date__c, !!r.FPI_Date__c, null)
        ];
    }

    // SIV summary line in the header metaline (client mockup 2026-11-18): "SIV <date> · held/scheduled/pending".
    // Reads SIV_Scheduled_Date__c (the actual planned/visit date entered by ops) - NOT
    // SIV_Milestone_Status_Date__c, which is only a "status last changed" stamp (a DateTime, not a Date)
    // and was producing "SIV Nov NaN, 2026" when run through fmtLong. Always returns a value so the line
    // shows "Not Scheduled" instead of disappearing when there's no date yet.
    sivSummary(row) {
        const r = row.values;
        const dateIso = r.SIV_Scheduled_Date__c;
        if (!dateIso) return { date: 'Not Scheduled', verb: '' };
        const value = r.SIV_Milestone_Status__c;
        const verb = value === 'Occurred' ? 'held' : value === 'Scheduled' ? 'scheduled' : 'pending';
        return { date: fmtLong(dateIso), verb };
    }

    teamGrid(row) {
        const byRole = this.team[row.id] || {};
        return TEAM_GROUPS.map(g => ({
            key: g.key,
            label: g.label,
            roles: g.roles.map(r => {
                const names = byRole[r.role] || [];
                const members = names.map(n => ({ key: n, name: n, initials: initials(n) }));
                return {
                    key: r.key, label: r.label, multi: r.multi, members,
                    showNotAssigned: !r.multi && members.length === 0,
                    studyId: row.id
                };
            })
        }));
    }

    locationsOf(r) {
        const set = this.siteLocations[r.id];
        if (set && set.size) return [...set];
        return r.studyLocation ? [r.studyLocation] : [];
    }
    get locationRows() {
        if (this.location === ALL_LOCATIONS) return this.rows;
        return this.rows.filter(r => {
            const locs = this.locationsOf(r);
            return this.location === NO_SITE ? locs.length === 0 : locs.includes(this.location);
        });
    }
    get locationOptions() {
        const names = new Set(); let unsited = false;
        this.rows.forEach(r => { const l = this.locationsOf(r); if (l.length) l.forEach(x => names.add(x)); else unsited = true; });
        if (this.location !== ALL_LOCATIONS && this.location !== NO_SITE) names.add(this.location);
        const opts = [{ label: 'All locations', value: ALL_LOCATIONS }, ...[...names].sort().map(n => ({ label: n, value: n }))];
        if (unsited) opts.push({ label: 'No site yet', value: NO_SITE });
        return opts;
    }
    get sortOptions() { return SORTS; }

    get counts() {
        const rows = this.locationRows;
        const c = { onboarding: 0, active: 0, completed: 0 };
        rows.forEach(r => { c[r.bucket]++; });
        return c;
    }
    get tabs() {
        const c = this.counts;
        return [
            { key: 'onboarding', label: 'Onboarding', count: c.onboarding, cls: 'emsp-tab' + (this.tab === 'onboarding' ? ' emsp-tab-active' : '') },
            { key: 'active', label: 'Active', count: c.active, cls: 'emsp-tab' + (this.tab === 'active' ? ' emsp-tab-active' : '') },
            { key: 'completed', label: 'Completed & canceled', count: c.completed, cls: 'emsp-tab' + (this.tab === 'completed' ? ' emsp-tab-active' : '') }
        ];
    }
    get tabBannerText() {
        if (this.tab === 'onboarding') return 'Showing studies with status Onboarding or On Hold. Completed and Canceled studies leave this view automatically; their records stay under Completed & canceled.';
        if (this.tab === 'active') return 'Showing studies with status Active.';
        return 'Showing studies with status Completed or Canceled - kept here for history, out of the active views.';
    }
    get filteredRows() {
        const s = this.search.trim().toLowerCase();
        return this.locationRows.filter(r => {
            if (r.bucket !== this.tab) return false;
            return !s || r.haystack.includes(s) || this.locationsOf(r).join(' ').toLowerCase().includes(s);
        }).sort((a, b) => {
            if (this.sortBy === 'sponsor') return a.sponsor.localeCompare(b.sponsor);
            if (this.sortBy === 'priority') return (b.values.Priority__c === 'Urgent') - (a.values.Priority__c === 'Urgent') || a.sponsor.localeCompare(b.sponsor);
            if (this.sortBy === 'siv') {
                const av = a.values.SIV_Milestone_Status_Date__c, bv = b.values.SIV_Milestone_Status_Date__c;
                if (!av && !bv) return a.sponsor.localeCompare(b.sponsor);
                if (!av) return 1; if (!bv) return -1;
                return av.localeCompare(bv);
            }
            if (this.sortBy === 'awarded') {
                if (!a.awardedDate && !b.awardedDate) return a.sponsor.localeCompare(b.sponsor);
                if (!a.awardedDate) return 1; if (!b.awardedDate) return -1;
                return b.awardedDaysAgo - a.awardedDaysAgo;
            }
            // 'greenlight': soonest est./actual internal greenlight first, undated studies sort last
            if (!a.greenlightDate && !b.greenlightDate) return a.sponsor.localeCompare(b.sponsor);
            if (!a.greenlightDate) return 1;
            if (!b.greenlightDate) return -1;
            return a.greenlightDate.localeCompare(b.greenlightDate);
        });
    }
    get visibleRows() {
        return this.filteredRows.map(r => {
            const siteReadiness = this.siteReadinessItems(r);
            const timeline = this.timeline(r);
            const anyOverdue = timeline.some(n => n.cls.includes('emtl-overdue'));
            const accentClass = 'emsp-scard' + (r.greenlit ? ' emsp-accent-green' : anyOverdue ? ' emsp-accent-red' : ' emsp-accent-amber');
            return {
                ...r,
                accentClass,
                sivSummary: this.sivSummary(r),
                workstreams: this.workstreamColumns(r),
                finance: this.financeColumn(r),
                activationGreenlight: this.activationGreenlight(r),
                timeline,
                fpiNode: timeline[6],
                teamGrid: this.teamGrid(r),
                location: this.locationsOf(r).join(', ') || 'Not assigned',
                siteReadiness, siteReadinessSummary: this.siteReadinessSummary(siteReadiness),
                editingFpi: !!this.editingFpi[r.id],
                greenlightDotCls: 'emsp-gl-dot' + (r.greenlit ? ' emsp-gl-dot-yes' : ''),
                greenlightLabelText: r.greenlit ? `Greenlit ${fmtShort(r.greenlightDate)}` : 'Pending',
                greenlightMainCls: 'emsp-gl-main' + (r.greenlit ? ' emsp-gl-text-green' : ''),
                priorityRoutineCls: 'emsp-pri-btn emsp-pri-left' + (r.values.Priority__c !== 'Urgent' ? ' emsp-pri-active-routine' : ''),
                priorityUrgentCls: 'emsp-pri-btn emsp-pri-right' + (r.values.Priority__c === 'Urgent' ? ' emsp-pri-active-urgent' : ''),
                updatedText: r.updatedDays === null ? '' : r.updatedDays === 0 ? 'Updated today' : r.updatedDays === 1 ? 'Updated yesterday' : `Updated ${r.updatedDays} days ago`,
                updatedCls: 'emsp-updated' + (r.updatedStale ? ' emsp-updated-stale' : '')
            };
        });
    }
    get hasRows() { return this.filteredRows.length > 0; }
    get showEmpty() { return this.loaded && !this.hasRows && !this.gqlErrors; }
    get errorText() { return this.gqlErrors ? this.gqlErrors.map(e => e.message).join('; ') : ''; }

    async handleEditTeam(evt) {
        const id = evt.currentTarget.dataset.id;
        const result = await EmStudyTeamModal.open({ size: 'medium', careProgramId: id });
        if (result === 'saved' && this.wiredTeamResult) refreshGraphQL(this.wiredTeamResult);
    }

    handleTab(evt) { this.tab = evt.currentTarget.dataset.key; }
    handleSort(evt) { this.sortBy = evt.detail.value; }
    handleSearch(evt) { this.search = evt.target.value || ''; }
    handleLocation(evt) {
        this.location = evt.detail.value || ALL_LOCATIONS;
        try { window.localStorage.setItem(LOCATION_KEY, this.location); } catch (e) { /* storage unavailable: filter still works for this visit */ }
    }

    async saveFields(id, fields) {
        this.saveError = '';
        try {
            await updateRecord({ fields: { Id: id, ...fields } });
            await refreshGraphQL(this.wiredPortfolio);
        } catch (e) {
            this.saveError = (e && e.body && e.body.message) || 'Could not save that change.';
        }
    }
    saveField(id, field, value) { return this.saveFields(id, { [field]: value }); }

    // Checking an unchecked box sets the field to that value. Un-checking the current box (2026-11-04, client ask)
    // clears the workstream back to not-started: blank for every one of these picklist fields - the same
    // "nothing picked yet" state pre-existing studies start in (see milestoneState's currentIdx -1 case).
    // Clearing re-enables every box in the row since currentIdx goes back to -1. Earlier values are disabled
    // in the template, so this only ever un-checks the current one.
    // Stamps/clears the paired *_Status_Date__c in the same save (2026-11-23) - this is now the only place
    // that sets these fields, replacing EM_Milestone_Status_Stamp, so the date is written here instead of
    // left for a before-save flow to infer. Uses the browser's clock, not a server timestamp - acceptable
    // since this is the sole write path for these fields (confirmed: no other layout/flow/Apex touches them).
    handleMilestoneCheck(evt) {
        const { id, field, value } = evt.currentTarget.dataset;
        const checked = evt.target.checked;
        const payload = checked ? value : null;
        const dateField = DATE_FIELD_BY_STATUS_FIELD[field];
        const fields = { [field]: payload };
        if (dateField) fields[dateField] = checked ? new Date().toISOString() : null;
        this.saveFields(id, fields);
    }

    // Finance's radio inputs: clicking an unchecked one always fires change with checked = true (browsers
    // don't re-fire change on reselecting an already-checked radio), so there's no uncheck/clear case here -
    // Finance always has a value once a record exists (defaults to "No template(s)"). Stamps
    // Finance_Milestone_Status_Date__c here too (see handleMilestoneCheck comment) - every stage change,
    // forward or back, re-stamps to now.
    handleFinanceCheck(evt) {
        const { id, field, value } = evt.currentTarget.dataset;
        const dateField = DATE_FIELD_BY_STATUS_FIELD[field];
        const fields = { [field]: value };
        if (dateField) fields[dateField] = new Date().toISOString();
        this.saveFields(id, fields);
    }

    handleExtensionToggle(evt) {
        this.saveField(evt.currentTarget.dataset.id, 'Extension_Study__c', evt.target.checked);
    }
    handlePriorityClick(evt) {
        const { id, value } = evt.currentTarget.dataset;
        this.saveField(id, 'Priority__c', value);
    }
    handleParentStudyPick(evt) {
        const recordId = (evt.detail && evt.detail.recordId) || null;
        this.saveField(evt.currentTarget.dataset.id, 'Parent_Study__c', recordId);
    }
    handleFpiEditStart(evt) {
        const id = evt.currentTarget.dataset.id;
        this.editingFpi = { ...this.editingFpi, [id]: true };
    }
    async handleFpiChange(evt) {
        const id = evt.currentTarget.dataset.id;
        this.editingFpi = { ...this.editingFpi, [id]: false };
        await this.saveField(id, 'FPI_Date__c', evt.target.value || null);
    }
    handleSiteReadinessCheck(evt) {
        const { id, field, picklist3 } = evt.currentTarget.dataset;
        const checked = evt.target.checked;
        this.saveField(id, field, picklist3 === 'true' ? (checked ? 'Ready' : 'Not Ready') : checked);
    }
}