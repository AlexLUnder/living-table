import type { CampaignItemType, Language, RelationType } from './types.js';

/** Contenuti della campagna demo "Le Ombre di Valdris" / "The Shadows of Valdris" per lingua. */

interface SeedPc {
  name: string;
  playerName: string;
  race: string;
  charClass: string;
  inventory: string[];
  traits: string;
  ideals: string;
  bonds: string;
  flaws: string;
  oaths: string;
  secrets: string;
}

interface SeedNpc {
  name: string;
  role: string;
  personality: string;
  goals: string;
  secrets: string;
}

interface SeedThread {
  title: string;
  description: string;
  linkedEntities: string[];
}

interface SeedEvent {
  summary: string;
  tags: string[];
}

export interface SeedCampaignContent {
  title: string;
  setting: string;
  tavern: { name: string; description: string };
  catacombs: { name: string; description: string };
  /** Lyra, Kael, Thorek (in quest'ordine). */
  pcs: [SeedPc, SeedPc, SeedPc];
  /** Brann, Seraphina, Vex (in quest'ordine). */
  npcs: [SeedNpc, SeedNpc, SeedNpc];
  threads: [SeedThread, SeedThread, SeedThread];
  rails: string[];
  events: SeedEvent[];
  welcome: string;
}

export interface StarterPrepContent {
  monsters: Array<{
    name: string;
    cr: string;
    hp: number;
    ac: number;
    sizeCells: number;
    color: string;
    attacks: string;
    abilities: string;
    notes: string;
  }>;
  items: Array<{
    name: string;
    itemType: CampaignItemType;
    rarity: string;
    description: string;
    dmSecret: string;
    revealedToPlayers: boolean;
  }>;
  relations: Array<{
    sourceName: string;
    targetName: string;
    relationType: RelationType;
    description: string;
    secretDm: boolean;
  }>;
}

export const SEED_CAMPAIGN: Record<Language, SeedCampaignContent> = {
  it: {
    title: 'Le Ombre di Valdris',
    setting:
      'Dark fantasy gotico e investigativo nella città portuale di Valdris, dove la nebbia nasconde patti antichi e gilde in guerra.',
    tavern: {
      name: 'La Locanda del Corvo Cieco',
      description:
        'Travi annerite dal fumo di torba, un camino che scoppietta contro la pioggia battente sui vetri piombati e tavoli segnati dai coltelli dei contrabbandieri.',
    },
    catacombs: {
      name: 'Le Catacombe Sotto la Piazza',
      description:
        'Archivolti umidi ricoperti di salnitro, acqua nera alle caviglie e sigilli runici scalfiti di recente lungo i sarcofagi dimenticati.',
    },
    pcs: [
      {
        name: 'Lyra Valen',
        playerName: 'Giocatore 1',
        race: 'Umana',
        charClass: 'Paladina (Giuramento della Luce)',
        inventory: ['Spada Lunga Benedetta', 'Scudo araldico spezzato', 'Simbolo sacro del Sole d’Ambra', '2 Pozioni di Guarigione'],
        traits: 'Diretta, incorruttibile in apparenza, fatica a tollerare chi tratta con la malavita.',
        ideals: 'La verità deve emergere anche quando brucia chi la pronuncia.',
        bonds: 'Cerca suo fratello minore, scomparso durante la notte delle lanterne spente.',
        flaws: 'Quando qualcuno menziona l’Ordine della Cenere perde la lucidità.',
        oaths: 'Giuramento: non mentire mai sotto giuramento sacro e non abbandonare mai un innocente ferito.',
        secrets: 'Il suo scudo apparteneva a un inquisitore che ora sospetta essere un traditore.',
      },
      {
        name: 'Kael "Ombra" Corvus',
        playerName: 'Giocatore 2',
        race: 'Mezzelfo',
        charClass: 'Ladro (Mistificatore)',
        inventory: ['Due pugnali d’argento', 'Attrezzi da scasso', 'Anello con sigillo contraffatto', 'Mantello logoro'],
        traits: 'Parla con sarcasmo per tenere tutti a distanza; osserva sempre le vie di fuga.',
        ideals: 'Ogni serratura esiste solo per mettere alla prova chi ha abbastanza fegato.',
        bonds: 'Deve la vita (e un grosso debito) al ricettatore Vex.',
        flaws: 'Non riesce a resistere a un segreto chiuso a chiave o a una scommessa rischiosa.',
        oaths: 'Regola personale: mai uccidere a sangue freddo chi non impugna un’arma.',
        secrets: 'Ha ancora in tasca la chiave rubata al messaggero del Consiglio tre notti fa.',
      },
      {
        name: 'Thorek Pietraferro',
        playerName: 'Giocatore 3',
        race: 'Nano delle Montagne',
        charClass: 'Chierico della Forgia',
        inventory: ['Martello da guerra runico', 'Diario di incisioni arcane', 'Kit da fabbro', 'Fiala di olio benedetto'],
        traits: 'Pragmatico, borbottone, giudica le persone dalla qualità del loro lavoro.',
        ideals: 'Ciò che viene forgiato col fuoco dura; le promesse vuote si spezzano.',
        bonds: 'Vuole recuperare l’Incudine d’Ossidiana trafugata dal suo clan.',
        flaws: 'È convinto che tutta la magia arcana non disciplinata porti alla rovina.',
        oaths: 'Voto: non lasciare mai che una reliquia della Forgia cada in mano ai cultisti.',
        secrets: 'Sente un sussurro metallico provenire dal proprio martello vicino alle catacombe.',
      },
    ],
    npcs: [
      {
        name: 'Mastro Brann',
        role: 'Locandiere del Corvo Cieco',
        personality: 'Nervoso, asciuga sempre lo stesso boccale, abbassa la voce quando nomina le guardie.',
        goals: 'Tenere la locanda fuori dai guai e proteggere sua figlia Marta.',
        secrets:
          'Nasconde nello scantinato una cassa consegnata da un cultista ferito due notti fa per paura di ritorsioni.',
      },
      {
        name: 'Lady Seraphina Thorne',
        role: 'Inviata del Consiglio di Valdris',
        personality: 'Glaciale, elegante, sceglie ogni parola come una lama.',
        goals: 'Recuperare la Reliquia del Patto prima che il culto la usi durante l’eclissi.',
        secrets: 'Sa che uno dei consiglieri finanzia segretamente l’Ordine della Cenere.',
      },
      {
        name: 'Vex "Dita Leste"',
        role: 'Ricettatore e informatore dei bassifondi',
        personality: 'Sorriso tagliente, cambia umore se non vede monete o favori sul tavolo.',
        goals: 'Riscuotere il debito di Kael e vendere informazioni al miglior offerente.',
        secrets: 'Ha visto chi ha comprato i pugnali rituali usati nell’omicidio del porto.',
      },
    ],
    threads: [
      {
        title: 'Il debito di Kael con Vex',
        description: 'Kael deve 150 monete d’oro (o un favore pericoloso) a Vex prima della luna nuova.',
        linkedEntities: ['Kael "Ombra" Corvus', 'Vex "Dita Leste"'],
      },
      {
        title: 'La cassa sigillata nello scantinato',
        description:
          'Un accolito dell’Ordine della Cenere è fuggito ferito lasciando una cassa runica al Corvo Cieco.',
        linkedEntities: ['Mastro Brann', 'Thorek Pietraferro', 'La Locanda del Corvo Cieco'],
      },
      {
        title: 'La scomparsa del fratello di Lyra',
        description:
          'Un testimone giura di aver visto un mantello dell’Ordine vicino alle catacombe sotto la piazza.',
        linkedEntities: ['Lyra Valen', 'Lady Seraphina Thorne'],
      },
    ],
    rails: [
      'Lady Seraphina non può morire in questa sessione.',
      'Non rivelare subito l’identità del traditore nel Consiglio.',
      'Mantieni un tono dark fantasy investigativo e teso, niente comicità slapstick.',
    ],
    events: [
      {
        summary: 'Il gruppo si è ritrovato alla Locanda del Corvo Cieco durante un violento temporale serale.',
        tags: ['Locanda del Corvo Cieco', 'Inizio'],
      },
      {
        summary: 'Lady Seraphina ha offerto 300 monete d’oro per indagare sulle sparizioni vicino alle catacombe.',
        tags: ['Lady Seraphina', 'Catacombe'],
      },
      {
        summary: 'Kael ha notato due sicari in mantello grigio osservare la porta sul retro della locanda.',
        tags: ['Kael', 'Ordine della Cenere'],
      },
    ],
    welcome:
      'Benvenuti a Valdris. La pioggia batte sui vetri del Corvo Cieco mentre Mastro Brann lancia occhiate nervose verso la cantina.',
  },
  en: {
    title: 'The Shadows of Valdris',
    setting:
      'Gothic investigative dark fantasy in the port city of Valdris, where the fog hides ancient pacts and warring guilds.',
    tavern: {
      name: 'The Blind Raven Inn',
      description:
        "Beams blackened by peat smoke, a fire crackling against the rain lashing the leaded windows, and tables scarred by smugglers' knives.",
    },
    catacombs: {
      name: 'The Catacombs Beneath the Square',
      description:
        'Damp vaults crusted with saltpeter, black water up to the ankles, and freshly scratched runic seals along forgotten sarcophagi.',
    },
    pcs: [
      {
        name: 'Lyra Valen',
        playerName: 'Player 1',
        race: 'Human',
        charClass: 'Paladin (Oath of Light)',
        inventory: ['Blessed Longsword', 'Broken heraldic shield', 'Holy symbol of the Amber Sun', '2 Potions of Healing'],
        traits: 'Blunt and, by all appearances, incorruptible; has little patience for anyone who deals with the underworld.',
        ideals: 'The truth must come out, even when it burns the one who speaks it.',
        bonds: 'Searching for her younger brother, who vanished on the night the lanterns went dark.',
        flaws: 'Loses her composure whenever someone mentions the Order of Ash.',
        oaths: 'Oath: never lie under a sacred oath, and never abandon a wounded innocent.',
        secrets: 'Her shield once belonged to an inquisitor she now suspects is a traitor.',
      },
      {
        name: 'Kael "Shadow" Corvus',
        playerName: 'Player 2',
        race: 'Half-Elf',
        charClass: 'Rogue (Arcane Trickster)',
        inventory: ['Two silver daggers', "Thieves' tools", 'Ring with a forged signet', 'Threadbare cloak'],
        traits: 'Hides behind sarcasm to keep everyone at arm’s length; always keeps an eye on the exits.',
        ideals: 'Every lock exists only to test whoever has the nerve to pick it.',
        bonds: 'Owes his life (and a hefty debt) to the fence Vex.',
        flaws: "Can't resist a secret under lock and key, or a risky bet.",
        oaths: "Personal rule: never kill in cold blood anyone who isn't holding a weapon.",
        secrets: "Still has the key he stole from the Council's messenger three nights ago.",
      },
      {
        name: 'Thorek Ironstone',
        playerName: 'Player 3',
        race: 'Mountain Dwarf',
        charClass: 'Cleric (Forge Domain)',
        inventory: ['Runic warhammer', 'Journal of arcane engravings', "Smith's tools", 'Vial of blessed oil'],
        traits: 'Practical and gruff; judges people by the quality of their work.',
        ideals: 'What is forged in fire endures; empty promises break.',
        bonds: 'Wants to recover the Obsidian Anvil stolen from his clan.',
        flaws: 'Convinced that undisciplined arcane magic only leads to ruin.',
        oaths: 'Vow: never let a relic of the Forge fall into cultist hands.',
        secrets: 'Hears a metallic whisper coming from his hammer whenever he is near the catacombs.',
      },
    ],
    npcs: [
      {
        name: 'Master Brann',
        role: 'Innkeeper of the Blind Raven',
        personality: 'Jumpy; forever polishing the same tankard, and he lowers his voice whenever the guards come up.',
        goals: 'Keep the inn out of trouble and protect his daughter Marta.',
        secrets:
          'Is hiding a crate in his cellar, left two nights ago by a wounded cultist; he keeps quiet for fear of reprisals.',
      },
      {
        name: 'Lady Seraphina Thorne',
        role: 'Envoy of the Council of Valdris',
        personality: 'Icy and elegant; she picks every word like a blade.',
        goals: 'Recover the Relic of the Pact before the cult can use it during the eclipse.',
        secrets: 'Knows that one of the councillors is secretly funding the Order of Ash.',
      },
      {
        name: 'Vex "Quickfingers"',
        role: 'Fence and informant from the slums',
        personality: 'Razor-edged smile; his mood sours the moment there are no coins or favors on the table.',
        goals: "Collect Kael's debt and sell information to the highest bidder.",
        secrets: 'Saw who bought the ritual daggers used in the harbor murder.',
      },
    ],
    threads: [
      {
        title: "Kael's Debt to Vex",
        description: 'Kael owes Vex 150 gold pieces (or a dangerous favor) before the new moon.',
        linkedEntities: ['Kael "Shadow" Corvus', 'Vex "Quickfingers"'],
      },
      {
        title: 'The Sealed Crate in the Cellar',
        description:
          'A wounded acolyte of the Order of Ash fled, leaving a rune-carved crate behind at the Blind Raven.',
        linkedEntities: ['Master Brann', 'Thorek Ironstone', 'The Blind Raven Inn'],
      },
      {
        title: "The Disappearance of Lyra's Brother",
        description: 'A witness swears they saw a cloak of the Order near the catacombs beneath the square.',
        linkedEntities: ['Lyra Valen', 'Lady Seraphina Thorne'],
      },
    ],
    rails: [
      'Lady Seraphina cannot die this session.',
      "Don't reveal the identity of the traitor on the Council too early.",
      'Keep the tone tense, investigative dark fantasy: no slapstick comedy.',
    ],
    events: [
      {
        summary: 'The party came together at the Blind Raven Inn during a violent evening storm.',
        tags: ['Blind Raven Inn', 'Beginning'],
      },
      {
        summary: 'Lady Seraphina offered 300 gold pieces to investigate the disappearances near the catacombs.',
        tags: ['Lady Seraphina', 'Catacombs'],
      },
      {
        summary: 'Kael spotted two grey-cloaked assassins watching the back door of the inn.',
        tags: ['Kael', 'Order of Ash'],
      },
    ],
    welcome:
      'Welcome to Valdris. Rain drums on the windows of the Blind Raven while Master Brann keeps glancing nervously toward the cellar.',
  },
};

export const STARTER_PREP: Record<Language, StarterPrepContent> = {
  it: {
    monsters: [
      {
        name: 'Accolito della Cenere',
        cr: '1',
        hp: 22,
        ac: 13,
        sizeCells: 1,
        color: '#a855f7',
        attacks: 'Pugnale Rituale +4 (1d4+2 perforanti + 1d4 necrotici)',
        abilities: 'Fiamma Sacra (CD 12), Visione Oscura 18m',
        notes: 'Porta un medaglione inciso con tre ceneri.',
      },
      {
        name: 'Sicario delle Ombre',
        cr: '3',
        hp: 45,
        ac: 15,
        sizeCells: 1,
        color: '#e11d48',
        attacks: '2x Spada Corta +6 (1d6+4) + Attacco Furtivo 2d6',
        abilities: 'Passo d’Ombra (teletrasporto 9m in luce fioca)',
        notes: 'Agisce in coppia fuori dalle locande.',
      },
    ],
    items: [
      {
        name: 'Chiave d’Argento Runica',
        itemType: 'indizio',
        rarity: 'Unica',
        description: 'Chiave fredda al tatto con il sigillo del Consiglio di Valdris.',
        dmSecret: 'Apre il reliquiario nascosto sotto le Catacombe della Piazza.',
        revealedToPlayers: false,
      },
      {
        name: 'Fiala di Fuoco dell’Alchimista',
        itemType: 'pozione',
        rarity: 'Comune',
        description: 'Liquido ambrato instabile: 1d4 danni da fuoco a contatto.',
        dmSecret: '',
        revealedToPlayers: true,
      },
    ],
    relations: [
      {
        sourceName: 'Kael',
        targetName: 'Vex',
        relationType: 'debito',
        description: 'Kael deve 150 mo o un favore pericoloso a Vex entro la luna nuova.',
        secretDm: false,
      },
      {
        sourceName: 'Mastro Brann',
        targetName: 'Lady Seraphina',
        relationType: 'segreto',
        description: 'Brann nasconde la cassa dell’Ordine temendo l’inquisizione di Seraphina.',
        secretDm: true,
      },
    ],
  },
  en: {
    monsters: [
      {
        name: 'Ash Acolyte',
        cr: '1',
        hp: 22,
        ac: 13,
        sizeCells: 1,
        color: '#a855f7',
        attacks: 'Ritual Dagger +4 (1d4+2 piercing + 1d4 necrotic)',
        abilities: 'Sacred Flame (DC 12), Darkvision 60 ft.',
        notes: 'Wears a medallion engraved with three marks of ash.',
      },
      {
        name: 'Shadow Assassin',
        cr: '3',
        hp: 45,
        ac: 15,
        sizeCells: 1,
        color: '#e11d48',
        attacks: '2x Shortsword +6 (1d6+4) + Sneak Attack 2d6',
        abilities: 'Shadow Step (teleport 30 ft. in dim light)',
        notes: 'Works in pairs outside taverns.',
      },
    ],
    items: [
      {
        name: 'Runed Silver Key',
        itemType: 'indizio',
        rarity: 'Unique',
        description: 'A key cold to the touch, bearing the seal of the Council of Valdris.',
        dmSecret: 'Opens the reliquary hidden beneath the catacombs under the square.',
        revealedToPlayers: false,
      },
      {
        name: "Vial of Alchemist's Fire",
        itemType: 'pozione',
        rarity: 'Common',
        description: 'Unstable amber liquid: deals 1d4 fire damage on contact.',
        dmSecret: '',
        revealedToPlayers: true,
      },
    ],
    relations: [
      {
        sourceName: 'Kael',
        targetName: 'Vex',
        relationType: 'debito',
        description: 'Kael owes Vex 150 gp or a dangerous favor by the new moon.',
        secretDm: false,
      },
      {
        sourceName: 'Master Brann',
        targetName: 'Lady Seraphina',
        relationType: 'segreto',
        description: "Brann is hiding the Order's crate, fearing Seraphina's inquisition.",
        secretDm: true,
      },
    ],
  },
};
