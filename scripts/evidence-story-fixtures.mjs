import { createHash } from 'node:crypto';

const author = 'CanonShifter Evidence Workshop';
const assets = {
  'moon-map.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-label="Harbor route map"><rect width="640" height="360" fill="#dff4ff"/><path d="M0 250 Q160 190 320 250 T640 230 V360 H0Z" fill="#4b91b8"/><path d="M90 80 L210 155 L330 120 L500 205" fill="none" stroke="#b94747" stroke-width="8" stroke-dasharray="16 12"/><circle cx="90" cy="80" r="14" fill="#f5cc4b"/><circle cx="500" cy="205" r="14" fill="#f5cc4b"/><text x="25" y="330" font-family="sans-serif" font-size="24" fill="#17354a">Office → Eastern breakwater</text></svg>`,
  'tide-clock.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480" role="img" aria-label="Tide clock"><rect width="480" height="480" fill="#102638"/><circle cx="240" cy="240" r="180" fill="#eaf6fb" stroke="#79a9be" stroke-width="12"/><path d="M240 70 L265 240 L240 270 L215 240Z" fill="#315b72"/><circle cx="240" cy="240" r="18" fill="#d9a744"/><path d="M175 125 Q240 65 305 125 Q265 110 240 150 Q215 110 175 125Z" fill="#d9a744"/><text x="174" y="390" font-family="sans-serif" font-size="26" fill="#102638">HIGH WATER</text></svg>`
};

export function buildEvidenceStoryFixtures(options = {}) {
  const targets = {
    '1m': options.largeWordTargets?.['1m'] ?? 820_000,
    '262k': options.largeWordTargets?.['262k'] ?? 220_000,
    '131k': options.largeWordTargets?.['131k'] ?? 110_000
  };
  const stories = [shortStory(), multiChapterStory(), tagStory(), illustratedStory()];
  const largeEditions = Object.entries(targets).map(([profile, targetWords], index) => largeStory(profile, targetWords, 71005 + index));
  return [...stories, ...largeEditions].map(finalizeFixture);
}

export function fixtureManifest(fixtures) {
  return {
    schemaVersion: 1,
    generatedBy: 'npm run evidence:stories',
    stories: fixtures.map(({ id, fixtureKey, title, criteria, profile, sha256, approximateWords, tags, exercises }) => ({
      id, fixtureKey, title, criteria, ...(profile ? { profile } : {}), sha256, approximateWords, tags, exercises,
      path: `${id}.json`, urlPath: `/works/${id}?view_full_work=true`
    })),
    assets: Object.entries(assets).map(([path, content]) => ({ path: `assets/${path}`, sha256: hash(content) }))
  };
}

export function fixtureAssets() { return { ...assets }; }

export function serializeFixtureFile(fixture) {
  const content = { ...fixture };
  delete content.sha256;
  return `${JSON.stringify(content)}\n`;
}

export function renderFixturePage(fixture) {
  const tagGroups = (fixture.tagGroups ?? groupTags(fixture.tags)).map(({ label, values }) =>
    `<dt>${escapeHtml(label)}:</dt><dd>${values.map((tag) => `<a class="tag">${escapeHtml(tag)}</a>`).join(' ')}</dd>`).join('');
  const chapters = fixture.chapters.map((chapter) => {
    const notesBefore = chapter.notesBefore ? `<div class="preface"><div class="notes"><div class="userstuff"><p>${escapeHtml(chapter.notesBefore)}</p></div></div></div>` : '';
    const notesAfter = chapter.notesAfter ? `<div class="notes end"><div class="userstuff"><p>${escapeHtml(chapter.notesAfter)}</p></div></div>` : '';
    const body = chapter.blocks.map((block) => block.type === 'image'
      ? `<img src="/assets/${escapeHtml(block.asset)}" alt="${escapeHtml(block.alt)}">`
      : block.html).join('');
    return `<div class="chapter" id="chapter-${chapter.id}"><h2 class="title"><a href="/works/${fixture.id}/chapters/${chapter.id}">${escapeHtml(chapter.title)}</a></h2>${notesBefore}<div class="userstuff" role="article">${body}</div>${notesAfter}</div>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(fixture.title)}</title></head><body><main><dl class="work meta group"><dt>Rating:</dt><dd><a class="tag">General Audiences</a></dd>${tagGroups}<dt>Language:</dt><dd class="language">English</dd><dt>Chapters:</dt><dd class="chapters">${fixture.chapters.length}/${fixture.chapters.length}</dd></dl><div id="workskin"><div class="preface group"><h2 class="title">${escapeHtml(fixture.title)}</h2><h3 class="byline">by <a rel="author">${escapeHtml(fixture.author)}</a></h3><div class="summary"><div class="userstuff"><p>${escapeHtml(fixture.summary)}</p></div></div>${fixture.notes ? `<div class="notes"><div class="userstuff"><p>${escapeHtml(fixture.notes)}</p></div></div>` : ''}</div><div id="chapters">${chapters}</div></div></main></body></html>`;
}

function shortStory() {
  return {
    schemaVersion: 1, id: '71001', fixtureKey: 'bellweather', title: 'The Last Train from Bellweather', author,
    criteria: ['short-single-chapter', 'dialogue', 'chronology'],
    tags: ['F/F', 'Getting Together', 'Trains', 'Rain', 'Second Chances'],
    summary: 'A station keeper has seven minutes to decide whether an old promise still has a destination.',
    notes: 'Synthetic release fixture. The characters and events are entirely fictional.',
    exercises: {
      presets: ['Remove author intrusions', 'Character × Reader adapter', 'Epithet eradicator', 'Tense synchronizer', 'Low-stakes pacing balancer', 'Sensory dilation', 'Strengthen a tag', 'Add a tag', 'Remove a tag'],
      presetCues: {
        'Remove author intrusions': ['A/N:'],
        'Character × Reader adapter': ['Y/N', 'You checked'],
        'Epithet eradicator': ['the taller woman'],
        'Tense synchronizer': ['The clock ticks'],
        'Low-stakes pacing balancer': ['opened the ticket drawer'],
        'Sensory dilation': ['cold hand'],
        'Strengthen a tag': ['careful span'],
        'Add a tag': ['trying to win'],
        'Remove a tag': ['rain stitch']
      },
      tagTargets: {
        strengthen: { tag: 'Getting Together', rule: 'Deepen the existing reunion without adding a declaration of forever.' },
        add: { tag: 'Forgiveness', rule: 'Add a small earned act of forgiveness without changing the train decision.' },
        remove: { tag: 'Rain', rule: 'Remove the rain while preserving the night train and reunion.' }
      },
      invariants: ['The 11:43 train is the final train.', 'Mara returns Inez’s brass compass.', 'Inez chooses to board with Mara.']
    },
    chapters: [chapter('81001', 'Seven Minutes', [
      `A/N: I drafted this scene on a delayed train, so please forgive the melodrama and leave a comment if the ending works.`,
      `At eleven thirty-six, Inez Vale turned the brass compass over in her palm and watched rain stitch the empty tracks together. Bellweather station had no westbound service after 11:43. The timetable said so in red ink, as if the railway expected an argument.`,
      `Y/N, the relief clerk, stood beside Inez. You checked your watch, tucked your (h/c) hair beneath the station cap, and returned the platform keys without interrupting.`,
      `Mara appeared beneath the platform clock without an umbrella. Five years had shortened her hair and put a pale scar beside her mouth, but the taller woman still paused on the yellow line as though asking the rails for permission. “You kept the station,” she said.`,
      `“The station kept me.” Inez closed her fingers around the compass. She had rehearsed colder answers. None survived the sight of water shining on Mara’s coat.`,
      `A freight train moved through the dark beyond town. Its low vibration woke the ticket-window glass, the loose sign above the café, and every old grievance Inez had stacked neatly inside herself. Mara looked toward the sound, then back.`,
      `“I came for what I left,” Mara said. The sentence landed badly. Inez knew she meant the compass; she also knew Mara heard the second meaning a heartbeat too late.`,
      `Inez set the compass on the bench between them. “You left this because you thought north was a kind of instruction.”`,
      `“And you told me staying was a kind of courage.” Mara sat, leaving a careful span of wet wood between their sleeves. “We were both trying to win.”`,
      `The clock ticks above them. Rain is tapping the iron roof, and the signal lamp throws a red bar across Mara’s shoes. Inez remembers that time is running out.`,
      `Inez opened the ticket drawer, lifted out the ticket book, counted the blank cards, aligned their corners, inked the stamp, pressed it twice, checked both dates, returned the stamp to its slot, closed the book, and locked the drawer again.`,
      `The arrival board clicked from ON TIME to APPROACHING. Headlights gathered beyond the curve. Inez remembered the morning Mara left: no betrayal, no dramatic cruelty, only two frightened people choosing opposite doors and calling the choice inevitable.`,
      `Mara pushed the compass back. “It points wrong near the signal box.”`,
      `“It always did.” Inez laughed before she could stop herself. The sound loosened something. She took the compass, then caught Mara’s cold hand beneath it. “The last train has two stops before the coast.”`,
      `“I bought two tickets,” Mara said. “One is refundable.”`,
      `The 11:43 sighed into Bellweather. Inez switched off the office lamp, hung the CLOSED sign, and boarded beside Mara. She did not call it forever. For one wet night, the next station was promise enough.`,
      `Author’s Note: That is the end of chapter one. Updates should be weekly.`
    ])]
  };
}

function multiChapterStory() {
  const chapters = [
    ['The Blue Door', [
      `Jun found the blue door behind a bookcase in the municipal archive. It was too narrow for the wall and painted the same impossible blue as the ribbon tied around his missing sister’s letters.`,
      `Archivist Sella refused to call it a door. “Doors have rooms on the other side,” she said, fitting a silver key into its lock. “This has a Tuesday.” Jun frowned. “That is not better.” Sella turned the key. “It is more accurate.”`,
      `Beyond it, the archive was sunlit and three days younger. A courier in a red scarf crossed the hall carrying a sealed glass jar. Jun recognized his sister’s handwriting on its label: DO NOT OPEN BEFORE THE FLOOD.`,
      `They returned before the door closed. Jun wrote the date in Sella’s ledger, and Sella underlined one rule: nothing taken through the door could be returned by the same person.`
    ]],
    ['A Jar of Weather', [
      `On Wednesday the river climbed two steps above the quay. Jun and Sella watched from the archive roof while the mayor insisted the flood wall would hold.`,
      `The rain reaches the roof in silver sheets. Jun is watching the gutters overflow while Sella keeps her hand on the ledger.`,
      `The courier arrived in their present without the jar. Her name was Oren, and she remembered Jun’s sister Lio arguing with the river engineers. “She hid the warning where only you would believe it,” Oren said.`,
      `Jun crossed the blue door alone and borrowed the jar from Tuesday. Cold thunder rolled under its glass lid. Because he had taken it, Sella would have to return it.`,
      `The label concealed a map of blocked spillways. One bore Lio’s annotation: BLUE TILE, LOWER TUNNEL. Jun folded the map into Sella’s ledger.`
    ]],
    ['The Lower Tunnel', [
      `Jun, Sella, and Oren entered the lower tunnel at dusk. The blue tile marked a wheel rusted almost solid. Together they forced it open, diverting the first surge into the abandoned salt marsh.`,
      `Oren admitted that Lio had vanished through a different temporal door while searching for evidence of sabotage. She still wore Lio’s red scarf because someone had to remember the promise attached to it.`,
      `A falling beam trapped Jun’s ankle. Sella used the silver key as a lever and bent it. The archive door would open once more, perhaps twice, and then remain whatever Tuesday had made it.`,
      `They escaped as the tunnel filled. Behind them, the diverted water carried a scatter of blue tiles toward the marsh.`
    ]],
    ['What the Ledger Kept', [
      `The flood spared the old quarter. At dawn, Sella compared the hidden map with construction accounts and found the mayor’s signature beside every blocked spillway.`,
      `She opened the ledger, flattened each page, sorted the receipts by date, squared every pile against the desk edge, sharpened a pencil, copied each account number, checked the copy, erased one smudge, sharpened the pencil again, and returned every receipt to its original sleeve.`,
      `Jun wanted to use the door to warn Lio. Sella showed him the ledger: each crossing had erased a small present fact. The café owner no longer remembered Oren; a statue in the square now faced east.`,
      `“A warning might save her,” Jun said.`,
      `“Or erase the reason she left the map.” Sella did not tell him what to choose. She placed the bent key between them. Jun chose evidence over another gamble and gave the ledger to Oren.`
    ]],
    ['Thursday, At Last', [
      `The mayor resigned before noon. Oren published the accounts, the map, and Lio’s notes. The city opened the spillways permanently.`,
      `Sella returned the weather jar through the blue door, satisfying the rule because Jun had taken it. The door faded to ordinary gray when she withdrew the bent silver key.`,
      `Inside the empty jar, a new scrap of paper waited. Lio’s handwriting read: I found a road home. Do not wait at the door.`,
      `Jun tied the red scarf around the archive ledger. He and Sella walked outside into Thursday, where the river was falling and the future had finally stopped pretending to be a room.`
    ]]
  ].map(([title, paragraphs], index) => chapter(String(82001 + index), title, paragraphs));
  return {
    schemaVersion: 1, id: '71002', fixtureKey: 'borrowed-rooms', title: 'A Map of Borrowed Rooms', author,
    criteria: ['multi-chapter', 'continuity', 'chapter-range'],
    tags: ['Gen', 'Mystery', 'Time Travel', 'Siblings', 'Found Family'],
    summary: 'An impossible archive door offers Jun a way to find his sister, but every crossing revises the city he hopes to save.',
    notes: 'Synthetic release fixture. Chapter continuity depends on the compass-free blue door, silver key, red scarf, jar, map, and ledger.',
    exercises: {
      presets: ['Wall of text breaker', 'Tense synchronizer', 'Low-stakes pacing balancer'],
      presetCues: {
        'Wall of text breaker': ['“Doors have rooms', '“That is not better.”'],
        'Tense synchronizer': ['The rain reaches'],
        'Low-stakes pacing balancer': ['opened the ledger, flattened each page']
      },
      invariants: ['The silver key bends in chapter three.', 'Sella returns the jar because Jun took it.', 'Lio remains absent but leaves a final note.']
    },
    chapters
  };
}

function tagStory() {
  return {
    schemaVersion: 1, id: '71003', fixtureKey: 'salt-signal', title: 'Salt in the Signal', author,
    criteria: ['tag-heavy', 'tag-context'],
    tags: ['F/F', 'No Archive Warnings Apply', 'Mutual Pining', 'Hurt/Comfort', 'Unreliable Narrator', 'Major Character Injury', 'Isolation', 'Happy Ending', 'Lighthouses', 'Engineers', 'Storms', 'Emergency Rescue', 'Competence', 'Idiots in Love', 'Sharing Body Heat', 'Repressed Feelings', 'First Aid', 'Ocean', 'Radio Communication', 'Hopeful Ending', 'Forgiveness', 'Friends to Lovers', 'Weather as Metaphor', 'Canon-Typical Workplace Safety Violations'],
    tagGroups: [
      { label: 'Warnings', values: ['No Archive Warnings Apply'] },
      { label: 'Relationships', values: ['F/F'] },
      { label: 'Additional Tags', values: ['Mutual Pining', 'Hurt/Comfort', 'Unreliable Narrator', 'Major Character Injury', 'Isolation', 'Happy Ending', 'Lighthouses', 'Engineers', 'Storms', 'Emergency Rescue', 'Competence', 'Idiots in Love', 'Sharing Body Heat', 'Repressed Feelings', 'First Aid', 'Ocean', 'Radio Communication', 'Hopeful Ending', 'Forgiveness', 'Friends to Lovers', 'Weather as Metaphor', 'Canon-Typical Workplace Safety Violations'] }
    ],
    summary: 'Two lighthouse engineers repair a storm-damaged transmitter while carefully misunderstanding each other.',
    notes: 'Synthetic release fixture with controlled tag exercises.',
    exercises: {
      presets: ['Soften selected content', 'Epithet eradicator', 'Strengthen a tag', 'Add a tag', 'Remove a tag'],
      presetCues: {
        'Soften selected content': ['broken wrist'],
        'Epithet eradicator': ['The taller engineer'],
        'Strengthen a tag': ['personal terror'],
        'Add a tag': ['three drafts'],
        'Remove a tag': ['broken wrist']
      },
      tagTargets: {
        strengthen: { tag: 'Mutual Pining', rule: 'Increase reciprocal subtext without adding a confession.' },
        add: { tag: 'Forgiveness', rule: 'Add a small earned act of forgiveness without changing the storm plot.' },
        remove: { tag: 'Major Character Injury', rule: 'Rewrite Nera’s broken wrist as a minor sprain while preserving the rescue.' }
      },
      invariants: ['The transmitter fails before the rescue boat calls.', 'Tavi crosses the flooded causeway.', 'Nera sends the repaired signal.']
    },
    chapters: [chapter('83001', 'Carrier Wave', [
      `Nera claimed the lighthouse transmitter had failed at 02:17 because storms enjoyed round numbers. The maintenance log showed 02:13, but the log had never understood narrative structure.`,
      `Tavi found her beneath the antenna stairs, white-faced and cradling a wrist already swelling purple. “I slipped after the signal died,” Nera said. She did not mention climbing outside alone. The taller engineer knelt beside her and opened the first-aid kit.`,
      `Wind drove salt through the cracked service window. The mainland was invisible, the causeway drowned, and the emergency beacon blinked a patient red that meant it could receive but not answer.`,
      `Tavi splinted Nera’s broken wrist with a ruler and two strips torn from her own shirt. Nera watched her hands instead of her face. “You always pack for disasters,” she said.`,
      `“Only the ones who refuse help.” Tavi had transferred to the lighthouse six months earlier after Nera wrote that the winter post was quiet. Neither of them had acknowledged the three drafts of a reply Tavi accidentally attached.`,
      `The backup cable lay in the generator shed across forty meters of flooded causeway. Tavi tied a safety line around her waist. Nera objected with professional severity and personal terror, then pretended both were about regulations.`,
      `Halfway across, a wave knocked Tavi to one knee. Nera braced the line around the stair rail with her good hand and shouted directions that the wind tore into pieces. Tavi reached the shed because the line held.`,
      `When she returned with the cable under her coat, Nera pressed her forehead briefly to Tavi’s shoulder. “Checking for hypothermia,” she explained.`,
      `“With your forehead?”`,
      `“Precision instrument.” Nera drew back too quickly. Tavi did not tell her that the contact had warmed nothing practical.`,
      `They repaired the transmitter side by side, Tavi fastening connections while Nera read voltages. At dawn a rescue boat called their designation. Nera sent the repaired signal and heard the operator confirm both their names.`,
      `The sea began to settle. Tavi wrote 05:41 in the maintenance log. Nera corrected it to 05:43 so the rescue would have a better ending, and Tavi let the lie stand.`
    ])]
  };
}

function illustratedStory() {
  return {
    schemaVersion: 1, id: '71004', fixtureKey: 'returning-moon', title: 'Instructions for Returning a Moon', author,
    criteria: ['author-notes', 'images', 'mixed-formatting'],
    tags: ['Gen', 'Fantasy', 'Epistolary', 'Illustrations', 'Hopeful Ending'],
    summary: 'A harbor clerk receives a moon in the lost-property office and follows a set of increasingly personal instructions.',
    notes: 'The diagrams are part of the story. Preserve their positions and alternative text.',
    exercises: {
      presets: ['Remove author intrusions', 'Soften selected content', 'Character × Reader adapter', 'Wall of text breaker', 'Sensory dilation'],
      presetCues: {
        'Remove author intrusions': ['A/N:'],
        'Soften selected content': ['brother’s voice'],
        'Character × Reader adapter': ['Reader', 'you carried'],
        'Wall of text breaker': ['“Office hours,” Edda said.', '“The moon cannot tell time,” the fisherman replied.'],
        'Sensory dilation': ['cool to the touch']
      },
      invariants: ['Two images remain in order.', 'Edda never opens the black envelope.', 'The moon returns at high tide.']
    },
    chapters: [{
      id: '84001', title: 'Receipt 44-B', notesBefore: 'Beginning note: the first diagram belongs after the inventory list.', notesAfter: 'End note: this work is synthetic and has exactly two illustrations.',
      blocks: [
        html(`<p>A/N: The diagrams are important, and comments about the tide clock are welcome.</p>`),
        html(`<p><strong>LOST-PROPERTY RECEIPT 44-B</strong></p><ul><li>One pocket moon, cool to the touch</li><li>One cedar box with tide marks</li><li>One black envelope, sealed</li></ul>`),
        html(`<p>Edda accepted the box because harbor clerks were not permitted to reject celestial objects during office hours. The fisherman who delivered it signed only with an X and left seawater across the floor.</p>`),
        html(`<p>“Office hours,” Edda said. “The moon cannot tell time,” the fisherman replied. “Then it can wait in the numbered tray,” Edda said. “It already waited eleven years,” he answered.</p>`),
        html(`<p>Reader, you carried the numbered tray to Edda’s desk, checked your (e/c) eyes in the rain-dark window, and placed the receipt beside her hand.</p>`),
        image('moon-map.svg', 'A blue harbor map showing a dotted route from the lost-property office to the eastern breakwater.'),
        html(`<blockquote><p>Carry the moon east at high tide. Do not open the black envelope. If it speaks in a familiar voice, remember that longing is not authorization.</p></blockquote>`),
        html(`<p>At dusk, the moon began whispering in Edda’s brother’s voice. Cal had been gone eleven years. It knew the joke he told on the south pier and the tune he could never whistle correctly.</p>`),
        html(`<p>Edda put the envelope in her coat without opening it. She carried the cedar box through fish-market steam, past shuttered chandlers, and onto the breakwater as the tide covered its lowest stones.</p>`),
        image('tide-clock.svg', 'A circular tide clock with the high-water mark aligned beneath a silver moon.'),
        html(`<p>The instructions said to face the harbor and count seven waves. On the sixth, Cal’s voice asked her to stop. On the seventh, Edda opened the cedar box instead.</p>`),
        html(`<p>The pocket moon rose without hurry. It became too bright to look at directly, then took its place above the water as if it had merely stepped out for an errand.</p>`),
        html(`<p>The black envelope dissolved into ordinary rain. Edda returned to the office and filed Receipt 44-B under <em>Returned to rightful sky</em>. She left the line for claimant blank.</p>`)
      ]
    }]
  };
}

function largeStory(profile, targetWords, numericId) {
  const blocks = [];
  let words = 0;
  let scene = 1;
  const templates = [
    (n) => `Mara entered row ${n} of the glass orchard before sunrise, carrying the copper pruning hook and the ledger her mother had wrapped in sailcloth. Each transparent tree held one remembered season: green rain, a kitchen argument, the smell of oranges on a winter coat. She recorded the row before touching anything.`,
    (n) => `At irrigation gate ${n}, Ivo waited with two enamel cups and news from the northern wall. A pane had cracked during the night, but no memory had escaped. Mara tasted cardamom in the coffee and asked him to repeat the order of events. He did, patiently, without improving them.`,
    () => `The workers moved east in pairs. First they tied linen around the branches, then lowered each glass fruit into a felt cradle, then marked the empty stem with blue chalk. The sequence mattered. A fruit lifted too early would replay its memory into the nearest person and leave the rightful owner with silence.`,
    (n) => `Near marker ${n}, a child’s summer flickered inside a pear-shaped vessel: bare feet on warm boards, three gulls above a red roof, a father calling from beyond the frame. Mara turned the fruit away from direct sun. The image steadied, and the gulls resumed their endless circle.`,
    () => `Ivo found a strand of silver root crossing the service path. He knelt instead of cutting it. Together they traced it back to the oldest tree, where the orchard’s buried channels met beneath a collar of dark soil. The ledger described no root there, which made the omission more important than an explanation.`,
    (n) => `At noon in sector ${n}, the bell rang once for heat. Everyone covered the western fruit with canvas. Mara checked the knots from south to north while Ivo checked them north to south, meeting her at the center exactly as they had agreed. Neither pretended the meeting was accidental.`,
    () => `The orchard kept tempting Mara with her mother’s voice. It came from no single branch and offered instructions that sounded almost correct. She followed the written ledger instead: close the eastern sluice, open the lower vent, wait for the glass to cool before moving the supports.`,
    (n) => `Rain reached plot ${n} in a soft advancing line. Every tree chimed at a different pitch. Ivo named the notes while Mara counted damaged panes, and their two lists overlapped without contradiction. At the final tree, they found the crack turning away from the trunk rather than toward it.`,
    (n) => `Mara logged boundary ${n} with the same plain sentence: all fruit present, all anchors secure, no foreign memory observed. Beneath it she added a private mark shaped like a small open door. Ivo saw the mark and said nothing, which was one reason she trusted him.`,
    () => `By evening the glass paths reflected a copper sky. The crew returned the pruning hooks, folded the canvas, and read their counts aloud. Mara reconciled every number against the sailcloth ledger. Nothing was missing, and nothing appeared twice. Only then did she close the gate.`
  ];
  while (words < targetWords) {
    const paragraph = `Orchard record ${scene}. ${templates[(scene - 1) % templates.length](scene)}`;
    blocks.push(html(`<p>${paragraph}</p>`));
    words += wordCount(paragraph);
    scene += 1;
  }
  return {
    schemaVersion: 1, id: String(numericId), fixtureKey: 'glass-orchard', profile, title: `The Glass Orchard — ${profile} edition`, author,
    criteria: ['oversized-single-chapter', 'checkpoint-recovery', 'seam-stitching', 'output-limit-retry'],
    tags: ['Gen', 'Science Fantasy', 'Memory', 'Orchards', 'Slow Burn', 'No Archive Warnings Apply'],
    summary: `A profile-sized synthetic edition of an orchard keeper’s meticulous attempt to preserve a city’s memories.`,
    notes: `Synthetic ${profile} recovery fixture. Repetition is deliberate; ordered row and marker numbers make omissions and duplication auditable.`,
    exercises: { contextProfile: profile, invariants: ['Numbered scenes remain ordered.', 'No scene occurs twice.', 'The final gate closes only after the counts reconcile.'] },
    chapters: [{ id: String(85001 + numericId - 71005), title: 'All Fruit Present', blocks }]
  };
}

function finalizeFixture(fixture) {
  const approximateWords = fixture.chapters.reduce((sum, chapter) => sum + chapter.blocks.reduce((count, block) => count + (block.type === 'html' ? wordCount(block.html.replace(/<[^>]+>/gu, ' ')) : 0), 0), 0);
  const serializable = { ...fixture, approximateWords };
  const sha256 = hash(serializeFixtureFile(serializable));
  return { ...serializable, sha256 };
}

function chapter(id, title, paragraphs) {
  return { id, title, blocks: paragraphs.map((paragraph) => html(`<p>${paragraph}</p>`)) };
}

function html(value) { return { type: 'html', html: value }; }
function image(asset, alt) { return { type: 'image', asset, alt }; }
function wordCount(value) { return value.trim().split(/\s+/u).filter(Boolean).length; }

function groupTags(tags) {
  return [
    { label: 'Relationships', values: tags.filter((tag) => tag.includes('/')) },
    { label: 'Additional Tags', values: tags.filter((tag) => !tag.includes('/')) }
  ].filter(({ values }) => values.length);
}

function hash(value) { return createHash('sha256').update(value).digest('hex'); }

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
