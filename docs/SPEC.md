# Especificación Técnica del Sistema: Virus! Online (`SPEC.md`)

## 1. Resumen del Dominio y Reglas Generales
- **Jugadores por sala:** Mínimo 2, máximo parametrizable por el Host entre 2 y 12 jugadores (Default: `6`). En partidas que inicien con 7 a 12 jugadores, el mazo se duplica automáticamente (`deckMultiplier = 2`).
- **Condición de victoria:** Gana de forma inmediata el primer jugador que logre tener en su cuerpo (`body`) **4 órganos sanos** de diferente color al mismo tiempo.
- **Definición de Órgano Sano:** Un `OrganSlot` cuyo `status` sea `HEALTHY` (sin modificadores), `VACCINATED` (1 medicina) o `IMMUNIZED` (2 medicinas). Un órgano en estado `INFECTED` NO cuenta para la victoria.
- **Regla de Unicidad de Color en el Cuerpo:** Ningún jugador puede tener en su `body` dos órganos del mismo `color` al mismo tiempo. El órgano `MULTICOLOR` actúa como un quinto color comodín independiente, por lo que un jugador puede llegar a tener hasta 5 órganos en mesa (Rojo, Verde, Azul, Amarillo y Multicolor), necesitando solo 4 de ellos sanos para ganar.

---

## 2. Composición Exacta del Mazo (68 Cartas)

El generador del mazo (`deck.ts`) debe instanciar exactamente **68 cartas** con identificadores únicos (`id`):

| Tipo (`CardType`) | Color (`CardColor`) | Subtipo (`TreatmentType`) | Cantidad | Total Categoría |
| :--- | :--- | :--- | :---: | :---: |
| `ORGAN` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `null` | 5 de cada color | 20 |
| `ORGAN` | `MULTICOLOR` | `null` | 1 | 1 |
| `VIRUS` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `null` | 4 de cada color | 16 |
| `VIRUS` | `MULTICOLOR` | `null` | 1 | 1 |
| `MEDICINE` | `RED`, `GREEN`, `BLUE`, `YELLOW`, `MULTICOLOR` | `null` | 4 de cada color | 20 |
| `TREATMENT` | `NONE` | `TRANSPLANT` (Trasplante) | 3 | 3 |
| `TREATMENT` | `NONE` | `ORGAN_THIEF` (Ladrón de Órganos) | 3 | 3 |
| `TREATMENT` | `NONE` | `CONTAGION` (Contagio) | 2 | 2 |
| `TREATMENT` | `NONE` | `LATEX_GLOVE` (Guante de Látex) | 1 | 1 |
| `TREATMENT` | `NONE` | `MEDICAL_ERROR` (Error Médico) | 1 | 1 |
| **TOTAL** | | | | **68** |

---

## 3. Contratos de Datos y Tipos (`@virus/shared`)

### 3.1. Enums y Entidades Base

```typescript
export type ExpansionId = 'VIRUS_2' | 'HALLOWEEN';
export type CardType = 'ORGAN' | 'VIRUS' | 'MEDICINE' | 'TREATMENT';
export type CardVariant = 'NORMAL' | 'EVOLVED' | 'EXPERIMENTAL' | 'BIONIC' | 'MUTANT';
export type CardColor =
  | 'RED'
  | 'GREEN'
  | 'BLUE'
  | 'YELLOW'
  | 'MULTICOLOR'
  | 'BIONIC'
  | 'ORANGE'
  | 'NONE';

export type TreatmentType =
  // Juego Base
  | 'TRANSPLANT'
  | 'ORGAN_THIEF'
  | 'CONTAGION'
  | 'LATEX_GLOVE'
  | 'MEDICAL_ERROR'
  // Virus! 2 Evolution
  | 'HAZMAT_SUIT'
  | 'SECOND_OPINION'
  | 'OVERTIME'
  | 'QUARANTINE'
  // Virus! Halloween
  | 'TRICK_OR_TREAT'
  | 'ALIEN_TRANSPLANT'
  | 'FAILED_EXPERIMENT'
  | 'BODY_SWAP'
  | 'APPARITION'
  | 'COLOR_THIEF';

export type OrganStatus = 'HEALTHY' | 'INFECTED' | 'VACCINATED' | 'IMMUNIZED';
export type RoomStatus = 'WAITING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED';
export type TurnSubPhase =
  | 'POST_SECOND_OPINION'
  | 'OVERTIME'
  | 'MUST_REDIRECT'
  | 'POST_APPARITION';

export interface Card {
  id: string;
  type: CardType;
  variant: CardVariant;
  color: CardColor;
  treatmentType: TreatmentType | null;
  name: string;
}

export interface OrganSlot {
  slotId: string;
  organCard: Card;      // Debe ser type === 'ORGAN'
  modifiers: Card[];    // Arreglo real de cartas VIRUS o MEDICINE apiladas
  status: OrganStatus;  // Calculado dinámicamente según modifiers
}
```

### 3.2. Estado Interno del Servidor (`GameState`)

```typescript
export interface ServerPlayer {
  playerId: string;
  sessionToken: string; // PRIVADO: nunca se envía a otros jugadores
  socketId: string | null;
  nickname: string;
  isHost: boolean;
  isConnected: boolean;
  hand: Card[];
  body: OrganSlot[];
  trickOrTreatCard: Card | null; // Carta Truco o Trato activa sobre el cuerpo
}

export interface ActionLog {
  actorId: string;
  actionType: 'PLAY_CARD' | 'DISCARD' | 'END_TURN' | 'AUTO_PASS' | 'LATEX_GLOVE_SKIP';
  cardPlayed?: string;
  targets?: string[];
  timestamp: string;
}

export interface PendingReaction {
  attackerId: string;
  defenderIds: string[];
  attackCard: Card;
  target: PlayCardTarget;
  openedAt: number;
  expiresAt: number;
  isRedirected: boolean;
  responses: Record<string, boolean>;
}

export interface PendingRedirect {
  card: Card;
  excludedPlayerIds: string[];
  isRedirected: true;
}

export interface GameState {
  roomId: string;
  status: RoomStatus;
  lastActivityTimestamp: number;
  config: {
	minPlayers: number;         // Default: 2
	maxPlayers: number;         // Parametrizable por el Host: entre 2 y 12 (Default: 6)
	organsToWin: number;        // Default: 4
	turnTimeoutSeconds: number; // Parametrizable por el Host: entre 15 y 120 (Default: 45)
	expansions: ExpansionId[];  // Default: []
	deckMultiplier: 1 | 2;      // 1 para 2–6 jugadores, 2 automático para 7–12 jugadores
  };
  turnState: {
    currentPlayerId: string;
    turnOrder: string[];
    direction: 1;
    turnNumber: number;
    turnStartedAt: number;
  };
  turnSubPhase?: TurnSubPhase;
  remainingPlays?: number;
  pendingReaction?: PendingReaction;
  pendingRedirect?: PendingRedirect;
  resumeSubPhase?: 'POST_SECOND_OPINION' | 'OVERTIME';
  apparitionCardId?: string;
  decks: {
    drawPile: Card[];
    discardPile: Card[];
    quarantinePile: Card[];
  };
  players: ServerPlayer[];
  winnerId: string | null;
  lastActionLog: ActionLog | null;
}
```

### 3.3. Estado Sanitizado para el Cliente (`ClientGameStateDTO`)

```typescript
export interface PublicOpponentDTO {
  playerId: string;
  nickname: string;
  isHost: boolean;
  isConnected: boolean;
  handCount: number; // Oculta las cartas reales del rival
  body: OrganSlot[];
  trickOrTreatCard: Card | null;
}

export type ClientPendingReactionDTO =
  | {
      canReact: true;
      attackerId: string;
      attackCard: Card;
      target: PlayCardTarget;
      expiresAt: number;
      isRedirected: boolean;
      defenderIds: string[]; // Solo contiene el playerId del defensor actual
    }
  | {
      canReact: false;
      attackerId: string;
      attackCard: Card;
      expiresAt: number;
      isRedirected: boolean;
    };

export interface ClientGameStateDTO {
  roomId: string;
  status: RoomStatus;
  config: {
	maxPlayers: number;
	turnTimeoutSeconds: number;
	expansions: ExpansionId[];
	deckMultiplier: 1 | 2;
  };
  turnState: {
    currentPlayerId: string;
    isMyTurn: boolean;
    turnOrder: string[];
    turnRemainingSeconds: number;
    turnNumber: number;
  };
  turnSubPhase?: TurnSubPhase;
  remainingPlays?: number;
  pendingReaction?: ClientPendingReactionDTO;
  pendingRedirect?: PendingRedirect;
  apparitionCardId?: string;
  decks: {
    drawPileCount: number; // Oculta el orden del mazo
    discardPileCount: number;
    topDiscardCard: Card | null;
    quarantinePile: Card[];
  };
  me: {
    playerId: string;
    nickname: string;
    isHost: boolean;
    hand: Card[];
    body: OrganSlot[];
    trickOrTreatCard: Card | null;
  };
  opponents: PublicOpponentDTO[];
  winnerId: string | null;
  lastActionLog: ActionLog | null;
}
```

---

## 4. Máquina de Estados de `OrganSlot` y Reglas de Jugadas

### 4.1. Compatibilidad de Colores y Modificadores Multicolor
1. **Compatibilidad Base con el Órgano:** Una carta modificadora (`VIRUS` o `MEDICINE`) es compatible con el órgano base de un `OrganSlot` si y solo si:
   - `modifier.color === organSlot.organCard.color`
   - O `modifier.color === 'MULTICOLOR'`
   - O `organSlot.organCard.color === 'MULTICOLOR'`
2. **Vulnerabilidad de la Medicina Multicolor:** Si un `OrganSlot` está en estado `'VACCINATED'` y su medicina apilada (`modifiers[0]`) tiene `color === 'MULTICOLOR'`, **cualquier carta `VIRUS` de cualquier color** (`RED`, `GREEN`, `BLUE`, `YELLOW` o `MULTICOLOR`) es válida sobre ese `OrganSlot` para destruir dicha vacuna multicolor.
3. **Vulnerabilidad del Virus Multicolor:** Si un `OrganSlot` está en estado `'INFECTED'` y su virus apilado (`modifiers[0]`) tiene `color === 'MULTICOLOR'`, **cualquier carta `MEDICINE` de cualquier color** (`RED`, `GREEN`, `BLUE`, `YELLOW` o `MULTICOLOR`) jugada por el dueño del órgano es válida sobre ese `OrganSlot` para curar/eliminar dicho virus multicolor. *(Nota: Para extirpar ese órgano añadiendo un segundo virus, o para inmunizar un órgano vacunado añadiendo una segunda medicina, la segunda carta sí debe cumplir la Compatibilidad Base con el `organCard` descrita en el punto 1).*

### 4.2. Transiciones de Estado en `OrganSlot`
1. **Aplicar `VIRUS` sobre un `OrganSlot` (propio o rival, cumpliendo la sección 4.1):**
   - Si `status === 'HEALTHY'`: se añade el virus a `modifiers`. El estado pasa a `'INFECTED'`.
   - Si `status === 'VACCINATED'`: la medicina que estaba en `modifiers` y el nuevo virus se envían a `discardPile`. `modifiers` queda vacío (`[]`) y el estado pasa a `'HEALTHY'`.
   - Si `status === 'INFECTED'`: el `organCard`, el virus previo y el nuevo virus se envían a `discardPile`. El `OrganSlot` se elimina del arreglo `body` del jugador.
   - Si `status === 'IMMUNIZED'`: **Jugada inválida**. Un órgano inmunizado no puede ser objetivo de virus.

2. **Aplicar `MEDICINE` sobre un `OrganSlot` (exclusivamente en el `body` propio, cumpliendo la sección 4.1):**
   - Si `status === 'HEALTHY'`: se añade la medicina a `modifiers`. El estado pasa a `'VACCINATED'`.
   - Si `status === 'INFECTED'`: el virus que estaba en `modifiers` y la nueva medicina se envían a `discardPile`. `modifiers` queda vacío (`[]`) y el estado pasa a `'HEALTHY'`.
   - Si `status === 'VACCINATED'`: se añade la segunda medicina a `modifiers`. El estado pasa a `'IMMUNIZED'`.
   - Si `status === 'IMMUNIZED'`: **Jugada inválida**. Ya tiene 2 medicinas.

### 4.3. Reglas Exactas de los 5 Tratamientos (`TREATMENT`)
Al jugarse cualquier carta de tratamiento, la carta de tratamiento en sí siempre va a `discardPile` tras resolver su efecto:

1. **`TRANSPLANT` (Trasplante):**
   - Selecciona dos `OrganSlot` pertenecientes a dos jugadores distintos (pueden ser el jugador activo y un rival, o dos rivales entre sí).
   - **Restricciones:**
     - Ninguno de los dos órganos puede tener `status === 'IMMUNIZED'`.
     - Tras el intercambio, ninguno de los dos jugadores puede quedar con dos órganos del mismo `color` en su `body`.
   - **Efecto:** Se intercambian ambos `OrganSlot` conservando intactos sus respectivos arreglos `modifiers` y `status`.

2. **`ORGAN_THIEF` (Ladrón de Órganos):**
   - Selecciona un `OrganSlot` del `body` de un rival para robarlo y añadirlo al `body` del jugador activo.
   - **Restricciones:**
     - El órgano objetivo no puede tener `status === 'IMMUNIZED'`.
     - El jugador activo no puede tener ya un órgano de ese mismo `color` en su propio `body`.
   - **Efecto:** El `OrganSlot` (con sus modificadores actuales) se mueve del `body` del rival al `body` del jugador activo.

3. **`CONTAGION` (Contagio):**
   - Permite al jugador activo trasladar uno o más virus desde sus propios órganos `INFECTED` hacia órganos de los demás jugadores.
   - **Restricciones:**
     - Debe realizarse al menos 1 transferencia válida (no se puede jugar `CONTAGION` sin mover ningún virus, aunque sí se puede descartar en modo descarte).
     - Cada `fromSlotId` debe pertenecer al jugador activo y tener `status === 'INFECTED'`.
     - Cada `toSlotId` debe pertenecer a otro jugador, tener `status === 'HEALTHY'` (estrictamente libre: sin virus ni vacunas) y ser de un color compatible con el virus que se le transfiere (`virus.color === toSlot.organCard.color || virus.color === 'MULTICOLOR' || toSlot.organCard.color === 'MULTICOLOR'`).
     - No se pueden enviar dos virus al mismo `toSlotId` dentro del mismo `CONTAGION` (porque tras recibir el primero deja de estar `HEALTHY`).
   - **Efecto:** Por cada transferencia, el virus sale de `fromSlot.modifiers` (dejando al órgano propio `HEALTHY`) y entra a `toSlot.modifiers` (dejando al órgano rival `INFECTED`).

4. **`LATEX_GLOVE` (Guante de Látex):**
   - No requiere seleccionar objetivo (`target: null`).
   - **Efecto inmediato:** Todas las cartas en el arreglo `hand` de todos los demás jugadores se mueven a `discardPile`, dejando sus manos vacías (`hand: []`).
   - **Efecto diferido en cambio de turno:** Cuando el turno llega a un jugador con `hand.length === 0`, el motor le reparte 3 cartas automáticamente desde `drawPile`, registra un `lastActionLog` con `'LATEX_GLOVE_SKIP'` y **pasa el turno inmediatamente al siguiente jugador**.

5. **`MEDICAL_ERROR` (Error Médico):**
   - Selecciona a un jugador objetivo (`targetPlayerId`) distinto del jugador activo.
   - **Efecto:** Intercambia por completo el arreglo `body` del jugador activo con el arreglo `body` del jugador objetivo, **incluyendo** los órganos `IMMUNIZED`. Es válido incluso si uno de los dos jugadores tiene `body: []`.

---

## 5. Protocolo WebSocket y Payloads de `game:action`

### 5.1. Catálogo de Eventos
- **Cliente → Servidor:**
  - `room:create`: `{ nickname: string, turnTimeoutSeconds?: number, expansions?: ExpansionId[], maxPlayers?: number }` (Timeout entero entre 15 y 120, default: `45`; `expansions` default: `[]`; `maxPlayers` entero entre 2 y 12, default: `6`)
  - `room:join`: `{ roomId: string, nickname: string }`
  - `room:leave`: `{ roomId: string }`
  - `room:reconnect`: `{ roomId: string, playerId: string, sessionToken: string }`
  - `game:start`: `{ roomId: string }`
  - `game:action`: `GameActionPayload` (ver sección 5.2)
  - `game:reaction`: `{ roomId: string, useHazmat: boolean, cardId?: string }` (Respuesta fuera de turno ante `PENDING_REACTION`)
  - `game:force_skip`: `{ roomId: string }` (Exclusivo para el Host cuando el jugador del turno actual tiene `isConnected === false`)
  - `game:rematch`: `{ roomId: string }`
- **Servidor → Cliente:**
  - `room:joined_success`: `{ roomId: string, playerId: string, sessionToken: string }`
  - `room:updated`: `{ roomId: string, status: RoomStatus, config: { maxPlayers: number, turnTimeoutSeconds: number, expansions: ExpansionId[] }, players: { playerId: string, nickname: string, isHost: boolean, isConnected: boolean }[] }`
  - `game:state_sync`: `ClientGameStateDTO`
  - `game:action_error`: `{ code: string, message: string }`
  - `game:over`: `{ winnerId: string, winnerNickname: string, finalState: ClientGameStateDTO }`

### 5.2. Esquemas Polimórficos de `game:action`

```typescript
export type PlayCardTarget =
  | null // ORGAN propio, LATEX_GLOVE, OVERTIME, APPARITION
  | { targetPlayerId: string; targetSlotId: string } // VIRUS, MEDICINE, ORGAN_THIEF, QUARANTINE, MUTANT, COLOR_THIEF
  | {
      targetPlayerId: string;
      targetSlotId: string;
      experimentMode: 'VIRUS' | 'MEDICINE';
    } // FAILED_EXPERIMENT
  | {
      firstPlayerId: string;
      firstSlotId: string;
      secondPlayerId: string;
      secondSlotId: string;
    } // TRANSPLANT
  | {
      sourcePlayerId: string;
      sourceSlotId: string;
      targetPlayerId: string;
      targetSlotId: string;
    } // ALIEN_TRANSPLANT
  | {
      transfers: Array<{
        fromSlotId: string;
        toPlayerId: string;
        toSlotId: string;
      }>;
    } // CONTAGION
  | { targetPlayerId: string } // MEDICAL_ERROR, SECOND_OPINION, TRICK_OR_TREAT
  | { direction: 'CLOCKWISE' | 'COUNTER_CLOCKWISE' }; // BODY_SWAP

export type GameActionPayload =
  | {
      roomId: string;
      playerId: string;
      actionType: 'DISCARD';
      payload: {
        cardIds: string[]; // Mínimo 1, máximo 3 cartas de la mano del jugador
      };
    }
  | {
      roomId: string;
      playerId: string;
      actionType: 'PLAY_CARD';
      payload: {
        cardId: string;
        target: PlayCardTarget;
      };
    }
  | {
      roomId: string;
      playerId: string;
      actionType: 'END_TURN';
    };
```

### 5.3. Pipeline Transaccional de Ejecución del Turno (6 Pasos)
Cada vez que el servidor procesa `game:action`:
1. **Verificación de Turno y Propiedad:** Confirmar que `status === 'IN_PROGRESS'`, que `turnState.currentPlayerId === playerId` y que las cartas indicadas existen en `player.hand`.
2. **Validación de Reglas de Dominio:** Ejecutar el validador de la acción. Si falla, emitir `game:action_error` únicamente al emisor y abortar sin mutar el estado.
3. **Mutación del Estado y Descarte:** Retirar la(s) carta(s) jugada(s) de `player.hand`, aplicar el efecto en el tablero y mover las cartas descartadas o destruidas a `decks.discardPile`.
4. **Reposición de Mano (Robo Automático):** Calcular `needed = 3 - player.hand.length`. Robar `needed` cartas de `decks.drawPile`.
   - **Reciclaje de Mazo:** Si `drawPile.length < needed`, robar primero las que quedan en `drawPile`, tomar todo `discardPile`, barajarlo con el algoritmo *Fisher-Yates*, asignarlo a `drawPile` (vaciando `discardPile`) y terminar de robar las cartas faltantes.
5. **Verificación de Victoria:** Recorrer todos los jugadores en `players`. Si algún jugador tiene `4` o más `OrganSlot` en su `body` cuyo `status` sea `'HEALTHY'`, `'VACCINATED'` o `'IMMUNIZED'`, asignar `winnerId = player.playerId`, cambiar `status = 'FINISHED'`, detener el temporizador de turno y emitir `game:over` y `game:state_sync`.
6. **Avance de Turno y Salto por Guante de Látex:** Si no hay ganador, avanzar `currentPlayerId` al siguiente jugador en `turnOrder`.
   - Si el nuevo jugador activo tiene `hand.length === 0`, repartirle inmediatamente 3 cartas desde `drawPile`, registrar `lastActionLog` y volver a avanzar `currentPlayerId` al siguiente jugador (en bucle por si varios jugadores seguidos tienen 0 cartas). Reiniciar el temporizador de `config.turnTimeoutSeconds` y emitir `game:state_sync` sanitizado a cada cliente.

---

## 6. Gestión de Salas, Reconexión por Nickname, Temporizadores y Limpieza

- **Generador de Códigos de Sala:** Cadenas aleatorias de 6 caracteres usando exclusivamente el alfabeto `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (sin `0`, `O`, `1`, `I`, `L`).
- **Salida y Desconexión en Estado `WAITING`:** Mientras la sala está en `WAITING`, si un jugador emite `room:leave` o se desconecta (`disconnect`), **se elimina inmediatamente** del arreglo `players` de la sala para no dejar jugadores fantasma desconectados en la sala de espera. Si era el Host (`isHost === true`), se transfiere `isHost = true` al siguiente jugador restante. Si la sala queda sin jugadores, se elimina del `Map`.
- **Salida en Partida en Curso (`IN_PROGRESS`):** Si un jugador emite `room:leave` o se desconecta durante una partida `IN_PROGRESS`, su registro se conserva con `isConnected = false` para no romper el ciclo de turnos ni perder sus cartas/órganos. Si el jugador que se desconecta en `IN_PROGRESS` tenía `isHost === true`, el rol `isHost = true` se transfiere dinámicamente al primer jugador que continúe con `isConnected === true` para que la sala nunca quede sin un Host activo capaz de gestionar la partida; si todos se desconectan, el primero en reconectarse asume `isHost = true`.
- **Reclamación de Asiento por Nickname (Case-Insensitive) en `room:join`:** Cuando un usuario intenta unirse a una sala mediante `room:join` (tanto en estado `WAITING` como en `IN_PROGRESS`), el servidor busca primero si en `gameState.players` existe un jugador cuyo `nickname` coincida ignorando mayúsculas/minúsculas y espacios extremos (`p.nickname.trim().toLowerCase() === nickname.trim().toLowerCase()`):
  - Si existe y tiene `isConnected === true`: rechaza la unión con `game:action_error` (`NICKNAME_TAKEN`, *"Ya existe un jugador conectado con ese nombre en la sala"*).
  - Si existe y tiene `isConnected === false`: **Reclama el asiento existente** (sin duplicar al usuario ni rechazar con error de partida ya iniciada). El servidor actualiza su `socketId`, marca `isConnected = true`, le emite `room:joined_success` con el `playerId` y `sessionToken` de ese asiento, emite `room:updated` a la sala y, si la partida está en `IN_PROGRESS` o `FINISHED`, le emite su `game:state_sync` (reactivando el temporizador de turno si todos estaban desconectados).
  - Si NO existe ningún jugador con ese `nickname`: procede como jugador nuevo (permitido únicamente si `status === 'WAITING'` y hay menos de config.maxPlayers jugadores).
- **Temporizador de Turno Parametrizable (`turnTimeoutSeconds`) y Salto Forzado por el Host (`game:force_skip`):**
  - Al iniciar cada turno se programa un timeout de `gameState.config.turnTimeoutSeconds` (entre 15 y 120 segundos, default 45s). Si expira sin jugada válida, el servidor ejecuta el **Auto-Pass**: descarta automáticamente `player.hand[0]` (o repone 3 cartas si tenía 0), roba 1 carta y avanza el turno registrando `actionType: 'AUTO_PASS'`.
  - Si el jugador del turno actual (`turnState.currentPlayerId`) tiene `isConnected === false`, el jugador con `isHost === true` puede emitir `game:force_skip` en cualquier momento para ejecutar el **Auto-Pass** de ese jugador desconectado de inmediato sin esperar a que expire el temporizador.
- **Garbage Collector:** Un `setInterval` cada 5 minutos elimina del `Map` de salas aquellas que lleven más de 10 minutos con todos los jugadores desconectados (`isConnected === false`) o más de 30 minutos sin cambios en `lastActivityTimestamp` estando en `WAITING` o `FINISHED`.
- **Orden de Turno Inicial y Rotación en Revanchas (`game:start` y `game:rematch`):**
  - En la primera partida de una sala (`game:start`), el arreglo `turnState.turnOrder` se construye con los jugadores conectados colocando al Host (`isHost === true`) en la primera posición (`turnOrder[0]`), quien recibe el primer turno (`currentPlayerId = turnOrder[0]`).
  - En cada revancha (`game:rematch`), el primer turno rota circularmente al siguiente jugador: tomando el `turnOrder` de la partida anterior (filtrado por los jugadores que continúen con `isConnected === true`), se desplaza el primer elemento al final del arreglo (`[...prevOrder.slice(1), prevOrder[0]]`), de modo que el nuevo `turnOrder[0]` (y `currentPlayerId`) sea el siguiente jugador en la mesa.
  
  ---

## 7. Sistema de Expansiones y `VIRUS_2` (Virus! 2 Evolution)

### 7.1. Configuración Modular de Expansiones
- `ExpansionId` se define como `'VIRUS_2' | 'HALLOWEEN'`.
- `room:create` acepta `expansions?: ExpansionId[]` (Default: `[]`).
- `GameState.config`, `ClientGameStateDTO.config` y `RoomUpdatedPayload.config` incluyen `expansions: ExpansionId[]`.
- Si `expansions` está vacío (`[]`), el generador del mazo instancia únicamente las 68 cartas clásicas. Si incluye `'VIRUS_2'`, añade las **33 cartas oficiales** de la expansión (**101 cartas en total**).

### 7.2. Extensión del Modelo de Cartas y Estado (`@virus/shared`)
- `CardVariant`: `'NORMAL' | 'EVOLVED' | 'EXPERIMENTAL' | 'BIONIC'` (Default: `'NORMAL'` para las cartas base).
- `CardColor` se amplía con `'BIONIC'`.
- `TreatmentType` se amplía con:
  - `'HAZMAT_SUIT'` (Traje de Protección)
  - `'SECOND_OPINION'` (Segunda Opinión)
  - `'OVERTIME'` (Horas Extra)
  - `'QUARANTINE'` (Cuarentena)
- `decks` en `GameState` añade `quarantinePile: Card[]`, y en `ClientGameStateDTO` añade `quarantinePile: Card[]` (visible públicamente en la zona de cuarentena). Al iniciar una revancha (`game:rematch`), se regenera el mazo completo recuperando todas las cartas de cuarentena.

### 7.3. Composición Exacta de las 33 Cartas de `VIRUS_2`

| Tipo (`CardType`) | Variante (`CardVariant`) | Color (`CardColor`) | Subtipo (`TreatmentType`) | Cantidad | Total |
| :--- | :--- | :--- | :--- | :---: | :---: |
| `ORGAN` | `NORMAL` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `null` | 1 de cada color | 4 |
| `ORGAN` | `BIONIC` | `BIONIC` | `null` | 1 | 1 |
| `VIRUS` | `EVOLVED` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `null` | 2 de cada color | 8 |
| `VIRUS` | `EVOLVED` | `MULTICOLOR` | `null` | 1 | 1 |
| `MEDICINE` | `EXPERIMENTAL` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `null` | 1 de cada color | 4 |
| `MEDICINE` | `EXPERIMENTAL` | `MULTICOLOR` | `null` | 3 | 3 |
| `TREATMENT` | `NORMAL` | `NONE` | `HAZMAT_SUIT` (Traje de Protección) | 4 | 4 |
| `TREATMENT` | `NORMAL` | `NONE` | `SECOND_OPINION` (Segunda Opinión) | 2 | 2 |
| `TREATMENT` | `NORMAL` | `NONE` | `OVERTIME` (Horas Extra) | 2 | 2 |
| `TREATMENT` | `NORMAL` | `NONE` | `QUARANTINE` (Cuarentena) | 4 | 4 |
| **TOTAL EXPANSIÓN** | | | | | **33** |

### 7.4. Reglas del Órgano Biónico, Virus Evolucionados y Medicinas Experimentales
1. **Órgano Biónico (`color === 'BIONIC'`, `variant === 'BIONIC'`):**
   - Cuenta como un órgano sano independiente para la victoria (ningún jugador puede tener dos órganos del mismo color; `BIONIC` es un sexto color único).
   - No puede ser objetivo de ninguna carta `VIRUS` ni `MEDICINE` (ni normales, ni evolucionadas/experimentales, ni por `CONTAGION`).
   - Al no tener 2 medicinas, su estado es permanentemente `HEALTHY` (nunca `IMMUNIZED`), por lo que **sí puede** ser robado con `ORGAN_THIEF`, intercambiado con `TRANSPLANT` o cambiado con `MEDICAL_ERROR`.
2. **Virus Evolucionados (`type === 'VIRUS'`, `variant === 'EVOLVED'`):**
   - Pueden infectar un órgano `HEALTHY`, destruir una vacuna en un órgano `VACCINATED` o extirpar un órgano `INFECTED` (siguiendo las reglas de compatibilidad de color de la sección 4.1).
   - **Resistencia a Medicinas Normales:** Si un `OrganSlot` está `INFECTED` con un Virus Evolucionado (`modifiers[0].variant === 'EVOLVED'`), **ninguna Medicina `NORMAL` puede jugarse sobre él**. Solo puede ser curado por una Medicina `EXPERIMENTAL` (compatible en color o si el virus evolucionado es `MULTICOLOR`) o retirado mediante `QUARANTINE`.
3. **Medicinas Experimentales (`type === 'MEDICINE'`, `variant === 'EXPERIMENTAL'`):**
   - **Sobre órgano `INFECTED` (con virus `NORMAL` o `EVOLVED`):** Cura la infección enviando tanto el virus como la Medicina Experimental a `discardPile`, dejando el órgano `HEALTHY`.
   - **Sobre órgano `HEALTHY` o `VACCINATED`:** Inmuniza el órgano **de forma instantánea**. Se añade la Medicina Experimental a `modifiers` y el estado del `OrganSlot` pasa directamente a **`'IMMUNIZED'`** (por lo que una Medicina Experimental aplicada a un órgano sano nunca queda en estado `VACCINATED` ni puede ser destruida por ningún virus).

### 7.5. Reglas Exactas de los 4 Tratamientos de `VIRUS_2`

1. **`QUARANTINE` (Cuarentena — 4 cartas):**
   - **Objetivo:** `{ targetPlayerId: string, targetSlotId: string }` (cualquier `OrganSlot` propio o rival en estado `'INFECTED'`).
   - **Efecto:** La carta `QUARANTINE` va a `discardPile`. El virus en `modifiers[0]` (sea `NORMAL` o `EVOLVED`) se retira del órgano (dejándolo `HEALTHY`) y se coloca en `decks.quarantinePile`, quedando fuera del juego por el resto de la partida actual.

2. **`SECOND_OPINION` (Segunda Opinión — 2 cartas):**
   - **Objetivo:** `{ targetPlayerId: string }` (un rival).
   - **Efecto:** La carta `SECOND_OPINION` va a `discardPile` e intercambia las cartas restantes de `hand` del jugador activo con todo el arreglo `hand` del rival objetivo (el rival comenzará su próximo turno con las cartas que recibió).
   - **Fase Post-Intercambio (`turnSubPhase: 'POST_SECOND_OPINION'`):** Si tras el intercambio el jugador activo recibió al menos 1 carta que tiene jugada válida en el tablero, el turno no termina de inmediato: el jugador activo puede **jugar opcionalmente 1 de las cartas recibidas** (`PLAY_CARD`), o bien pulsar **"Terminar Turno"** (`actionType: 'END_TURN'`), pero **tiene prohibido usar la acción `DISCARD`** en ese resto de turno. Al jugar esa carta opcional o enviar `END_TURN`, roba hasta tener 3 cartas y termina su turno.

3. **`OVERTIME` (Horas Extra — 2 cartas):**
   - **Objetivo:** `null`.
   - **Efecto:** La carta `OVERTIME` va a `discardPile` y activa `turnSubPhase: 'OVERTIME'` con `remainingPlays = 2`. Permite al jugador activo jugar hasta las otras 2 cartas restantes de su mano en este mismo turno sin robar cartas entre medio. Durante `OVERTIME` no se permite `DISCARD`, pero el jugador puede enviar `actionType: 'END_TURN'` en cualquier momento si no desea (o no puede) jugar más cartas. Cuando `remainingPlays === 0`, se queda sin cartas en mano o envía `END_TURN`, roba hasta 3 cartas y pasa el turno.

4. **`HAZMAT_SUIT` (Traje de Protección — 4 cartas):**
   - **No se puede jugar en el turno propio como acción normal** (en el turno propio solo puede descartarse en modo `DISCARD`). Se juega exclusivamente **en el turno de otro jugador** como reacción.
   - **Disparo de Ventana de Reacción (`PENDING_REACTION`):** Cuando el jugador activo juega una carta que afecta a uno o más rivales (`VIRUS` sobre órgano rival, `ORGAN_THIEF`, `TRANSPLANT` involucrando a un rival, `CONTAGION`, `MEDICAL_ERROR`, `SECOND_OPINION`, `LATEX_GLOVE`, `TRICK_OR_TREAT`, `ALIEN_TRANSPLANT`, `COLOR_THIEF`, `FAILED_EXPERIMENT` sobre órgano rival, `BODY_SWAP`, o bien `MEDICINE` / `QUARANTINE` sobre un órgano rival cuando el atacante porta `trickOrTreatCard` y ese rival tiene `trickOrTreatCard === null`), el servidor verifica si alguno de los rivales afectados posee al menos una carta `HAZMAT_SUIT` en su `hand`.
    - Si ningún rival afectado tiene `HAZMAT_SUIT` en mano: la jugada se resuelve de inmediato sin pausa.
    - Si algún rival afectado tiene `HAZMAT_SUIT` en mano: el estado del turno entra en `pendingReaction` (con un temporizador de reacción de 12 segundos) notificando al rival afectado qué carta e intento de jugada se está ejecutando contra él.
  - **Respuesta del Rival (`game:reaction` con `{ useHazmat: boolean, cardId?: string }`):**
    - Si responde `useHazmat: false` (o expiran los 12s): el ataque se ejecuta normalmente.
    - Si responde `useHazmat: true`: la carta `HAZMAT_SUIT` de su mano va a `discardPile`. **El defensor NO roba carta** (comenzará su próximo turno con una carta menos).
      - **Si la carta era masiva (`LATEX_GLOVE` o `BODY_SWAP`):** los defensores que usaron `HAZMAT_SUIT` quedan excluidos del efecto (conservan su mano intacta en `LATEX_GLOVE`, o conservan su cuerpo intacto siendo saltados en la rotación de `BODY_SWAP`), mientras el efecto se resuelve entre los jugadores restantes.
      - **Si la carta era dirigida (`VIRUS`, `ORGAN_THIEF`, `TRANSPLANT`, `CONTAGION`, `MEDICAL_ERROR`, `SECOND_OPINION`, `TRICK_OR_TREAT`, `ALIEN_TRANSPLANT`, `COLOR_THIEF`, `FAILED_EXPERIMENT`, o `MEDICINE`/`QUARANTINE` transfiriendo `TRICK_OR_TREAT`):** el defensor queda inmune a esa carta (sin recibir ningún efecto positivo ni negativo, ni `trickOrTreatCard`). El servidor evalúa si existe otro objetivo válido en toda la mesa fuera de los jugadores acumulados en `excludedPlayerIds` (incluyendo al propio atacante si la carta lo permite, p. ej., autoinfectarse con un virus o aplicarse la medicina/cuarentena a un órgano propio):
        - **Si NO existe ningún otro objetivo válido:** la carta atacante no tiene efecto, se envía a `discardPile` y la acción concluye (si el atacante portaba `trickOrTreatCard`, lo conserva).
        - **Si SÍ existe al menos un objetivo válido:** el turno entra en `MUST_REDIRECT`, obligando al jugador activo a seleccionar un nuevo objetivo válido (excluyendo a todos los jugadores acumulados en `excludedPlayerIds`). **Defensas Encadenadas sin Autoprotección:** Si la jugada redirigida vuelve a dirigirse contra otro rival que tenga `HAZMAT_SUIT` en mano, ese nuevo rival también puede activar su propio Traje de Protección (acumulándose en `excludedPlayerIds` y forzando una nueva redirección o el descarte de la carta si ya no quedan objetivos). Sin embargo, el jugador activo **nunca puede usar `HAZMAT_SUIT` durante su propio turno** (ni siquiera si se ve obligado a autoinfectarse) y ningún jugador puede responder con `HAZMAT_SUIT` al uso de otro `HAZMAT_SUIT`.

#### 7.5.5. Contrato de implementación (Misión 9B)
- **Flujo de sub-fases:** SECOND_OPINION abre POST_SECOND_OPINION (remainingPlays = 1, sin robar) si el jugador activo queda con ≥ 1 carta; OVERTIME abre OVERTIME con remainingPlays = min(2, mano) (un OVERTIME encadenado suma 2, limitado a la mano). Ambas se cierran con END_TURN, al agotar jugadas/cartas o por timeout del turno / game:force_skip (cierre automático reponiendo a 3). DISCARD está prohibido en POST_SECOND_OPINION, OVERTIME y MUST_REDIRECT. La victoria se verifica tras cada jugada.
- **pendingReaction (interno):** { attackerId, defenderIds, attackCard, target, expiresAt, openedAt, isRedirected, responses }. Solo se listan como defensores los rivales afectados, conectados y con HAZMAT_SUIT. La carta atacante sale temporalmente de la mano del atacante; el reloj del turno queda en pausa (turnRemainingSeconds congelado) y se devuelve el tiempo pausado al resolver. Duración: HAZMAT_REACTION_TIMEOUT_MS = 12000.
- **Resolución:** se resuelve cuando todos los defensores respondieron (game:reaction) o vence el plazo (pendientes = useHazmat: false); un defensor que se desconecta equivale a useHazmat: false. Quien usa el traje lo descarta sin robar. Errores: NO_PENDING_REACTION, NOT_A_DEFENDER, ALREADY_RESPONDED, INVALID_REACTION.
- **ClientGameStateDTO.pendingReaction:** un defensor que aún no respondió recibe { canReact: true, attackerId, attackCard, target, expiresAt, isRedirected, defenderIds: [suPropioId] }; el resto (incluido el atacante) recibe { canReact: false, attackerId, attackCard, expiresAt, isRedirected } sin defenderIds.
- **MUST_REDIRECT:** `pendingRedirect: { card, excludedPlayerIds, isRedirected: true }` (público). El atacante solo puede enviar `PLAY_CARD` con esa carta hacia un objetivo válido que no involucre a ninguno de los jugadores en `excludedPlayerIds` (`REDIRECT_REQUIRED` / `EXCLUDED_TARGET`). Si el nuevo objetivo incluye a otro rival con `HAZMAT_SUIT`, se abre una nueva ventana `pendingReaction` conservando los `excludedPlayerIds` previos para acumularlos si ese rival también se protege; si el objetivo es el propio atacante (p. ej. autoinfección) o no hay defensores con traje, se resuelve de inmediato. Si expira el turno en `MUST_REDIRECT`, el servidor elige el primer objetivo válido determinista (orden de mesa) o descarta la carta. Si la jugada interrumpida estaba en `OVERTIME`/`POST_SECOND_OPINION`, la sub-fase se retoma tras resolver.

---

## 8. Expansión `HALLOWEEN` (Virus! Halloween — 12 Cartas)

### 8.1. Tamaño del Mazo y Activación
- Al incluir `'HALLOWEEN'` en `config.expansions`, se añaden **12 cartas** al mazo:
  - Juego base + `HALLOWEEN` = **80 cartas**.
  - Juego base + `VIRUS_2` + `HALLOWEEN` = **113 cartas**.

### 8.2. Extensión del Modelo de Datos (`@virus/shared`)
- `CardVariant` añade `'MUTANT'`.
- `CardColor` añade `'ORANGE'`.
- `TreatmentType` añade:
  - `'TRICK_OR_TREAT'` (Truco o Trato)
  - `'ALIEN_TRANSPLANT'` (Trasplante Alienígena)
  - `'FAILED_EXPERIMENT'` (Experimento Fallido)
  - `'BODY_SWAP'` (Cambio de Cuerpos)
  - `'APPARITION'` (Aparición)
  - `'COLOR_THIEF'` (Ladrones de Colores)
- `PlayerState` y `ClientPlayerDTO` añaden `trickOrTreatCard: Card | null` (Default: `null`).
- `turnSubPhase` añade `'POST_APPARITION'`, acompañado de `apparitionCardId?: string` en `GameState` y `ClientGameStateDTO`.
- `ActionTarget` admite `direction?: 'CLOCKWISE' | 'COUNTER_CLOCKWISE'` (para `BODY_SWAP`) y `experimentMode?: 'VIRUS' | 'MEDICINE'` (para `FAILED_EXPERIMENT`).

### 8.3. Composición Exacta de las 12 Cartas de `HALLOWEEN`

| Tipo (`CardType`) | Variante (`CardVariant`) | Color (`CardColor`) | Subtipo (`TreatmentType`) | Cantidad | Total |
| :--- | :--- | :--- | :--- | :---: | :---: |
| `ORGAN` | `MUTANT` | `ORANGE` | `null` | 1 | 1 |
| `TREATMENT` | `NORMAL` | `NONE` | `TRICK_OR_TREAT` (Truco o Trato) | 1 | 1 |
| `TREATMENT` | `NORMAL` | `NONE` | `ALIEN_TRANSPLANT` (Trasplante Alienígena) | 2 | 2 |
| `TREATMENT` | `NORMAL` | `NONE` | `FAILED_EXPERIMENT` (Experimento Fallido) | 2 | 2 |
| `TREATMENT` | `NORMAL` | `NONE` | `BODY_SWAP` (Cambio de Cuerpos) | 1 | 1 |
| `TREATMENT` | `NORMAL` | `NONE` | `APPARITION` (Aparición) | 1 | 1 |
| `TREATMENT` | `NORMAL` | `RED`, `GREEN`, `BLUE`, `YELLOW` | `COLOR_THIEF` (Ladrones de Colores) | 1 de cada color | 4 |
| **TOTAL EXPANSIÓN** | | | | | **12** |

### 8.4. Reglas del Órgano Mutante (`MUTANT`)
- **Objetivo requerido:** `{ targetPlayerId: string, targetSlotId: string }` (un `OrganSlot` existente del propio jugador activo, de cualquier estado, siempre que el jugador no posea ya el Órgano Mutante).
- **Efecto:** El órgano propio seleccionado y todos sus modificadores (`modifiers`) se envían a `discardPile`, y el Órgano Mutante ocupa su lugar en estado `'HEALTHY'`.
- **Interacciones:** Al tener `color: 'ORANGE'`, cuenta como un color independiente para los 4 órganos sanos de victoria. No puede recibir cartas `VIRUS` ni `MEDICINE` de colores básicos (`RED`, `GREEN`, `BLUE`, `YELLOW`), pero sí cartas `MULTICOLOR` (normales, evolucionadas o experimentales) y cualquier `TREATMENT`.

### 8.5. Reglas de los 6 Tratamientos de `HALLOWEEN`

1. **`TRICK_OR_TREAT` (Truco o Trato — 1 carta):**
   - **Objetivo:** `{ targetPlayerId: string }` (un rival que no tenga ya `trickOrTreatCard`).
   - **Efecto:** La carta se coloca sobre el cuerpo del rival (`targetPlayer.trickOrTreatCard = card`). Mientras un jugador tenga `trickOrTreatCard !== null`, **no puede ganar la partida** aunque tenga $\ge 4$ órganos sanos.
   - **Transferencia:** Cuando un jugador con `trickOrTreatCard !== null` juega una carta que cura, vacuna o inmuniza un órgano de **otro jugador** (`MEDICINE` normal o experimental, `FAILED_EXPERIMENT` en modo `'MEDICINE'`, o `QUARANTINE` sobre un órgano rival), `trickOrTreatCard` se transfiere automáticamente al cuerpo de ese otro jugador **siempre que `targetPlayer.trickOrTreatCard === null`** (en salas con mazo doble, si el rival ya tiene otro `trickOrTreatCard`, el efecto sobre el órgano se aplica pero no hay transferencia). Mientras un jugador tenga `trickOrTreatCard`, los validadores permiten jugar medicinas sobre órganos rivales compatibles.
   - **Bloqueo con `HAZMAT_SUIT`:** Si el jugador activo con `trickOrTreatCard !== null` juega `MEDICINE` (normal o experimental), `QUARANTINE` o `FAILED_EXPERIMENT` en modo `'MEDICINE'` sobre un órgano de un rival libre (`targetPlayer.trickOrTreatCard === null`), ese rival puede activar `HAZMAT_SUIT` para rechazar la carta completa (quedándose sin la curación/vacuna/inmunización y sin recibir `trickOrTreatCard`). El atacante entra en `MUST_REDIRECT` buscando otro objetivo válido (otro rival —con defensas encadenadas si tiene traje— o un órgano propio compatible, caso en el cual el órgano propio recibe el beneficio y el atacante conserva `trickOrTreatCard`). Si no queda ningún objetivo válido fuera de `excludedPlayerIds`, la carta se descarta sin efecto y el atacante conserva `trickOrTreatCard`. Si el atacante **no** porta `trickOrTreatCard`, `QUARANTINE` sobre un rival no dispara ventana de reacción.

2. **`ALIEN_TRANSPLANT` (Trasplante Alienígena — 2 cartas):**
   - **Objetivo:** `{ sourcePlayerId, sourceSlotId, targetPlayerId, targetSlotId }` entre dos jugadores distintos (`sourcePlayerId !== targetPlayerId`).
   - **Efecto:** Intercambia ambos `OrganSlot` (con sus modificadores), **incluyendo órganos en estado `'IMMUNIZED'`**, siempre que ninguno de los dos jugadores quede con dos órganos del mismo color tras el intercambio.

3. **`FAILED_EXPERIMENT` (Experimento Fallido — 2 cartas):**
   - **Objetivo:** `{ targetPlayerId, targetSlotId, experimentMode: 'VIRUS' | 'MEDICINE' }` sobre cualquier `OrganSlot` (propio o rival) que esté en estado `'INFECTED'` o `'VACCINATED'`.
   - **Efecto:**
     - Si el órgano está `'INFECTED'` y `experimentMode === 'VIRUS'`: extirpa el órgano (envía el órgano, su virus y `FAILED_EXPERIMENT` a `discardPile`).
     - Si el órgano está `'INFECTED'` y `experimentMode === 'MEDICINE'`: si el virus existente es `NORMAL`, lo cura enviando virus y `FAILED_EXPERIMENT` a `discardPile` (órgano pasa a `'HEALTHY'`). Si el virus existente es `EVOLVED`, no puede curarse con medicina estándar (solo es válido en modo `'VIRUS'` para extirparlo).
     - Si el órgano está `'VACCINATED'` y `experimentMode === 'VIRUS'`: destruye la vacuna (envía la medicina y `FAILED_EXPERIMENT` a `discardPile`, órgano pasa a `'HEALTHY'`).
     - Si el órgano está `'VACCINATED'` y `experimentMode === 'MEDICINE'`: inmuniza el órgano (`FAILED_EXPERIMENT` se añade a `modifiers` y el estado pasa a `'IMMUNIZED'`).

4. **`BODY_SWAP` (Cambio de Cuerpos — 1 carta):**
   - **Objetivo:** `{ direction: 'CLOCKWISE' | 'COUNTER_CLOCKWISE' }`.
   - **Efecto:** Todos los jugadores no protegidos rotan su cuerpo completo (`organs` y `trickOrTreatCard`) hacia el jugador adyacente según `turnOrder` en el sentido elegido (`CLOCKWISE` = índice `+1`, `COUNTER_CLOCKWISE` = índice `-1`). Si algún rival bloquea el efecto con `HAZMAT_SUIT`, conserva su cuerpo intacto y la rotación se realiza únicamente entre los jugadores restantes (si quedan $< 2$, la carta se descarta sin efecto). Tras la rotación se verifica la condición de victoria empezando por el jugador activo en orden de turno.

5. **`APPARITION` (Aparición — 1 carta):**
   - **Objetivo:** `null` (requiere `decks.discardPile.length > 0`).
   - **Efecto:** Extrae la última carta de `decks.discardPile` (`recoveredCard`), envía `APPARITION` al tope de `decks.discardPile` y añade `recoveredCard` a la mano del jugador activo.
   - **Sub-fase `POST_APPARITION`:** Si `recoveredCard` tiene al menos una jugada legal en ese momento, el turno entra en `turnSubPhase = 'POST_APPARITION'` (`remainingPlays = 1`, `apparitionCardId = recoveredCard.id`), permitiendo al jugador jugar únicamente `recoveredCard` o pulsar `END_TURN` para conservarla en mano (sin `DISCARD`). Si `recoveredCard` no tiene jugadas válidas (p. ej. `HAZMAT_SUIT`), permanece en la mano y el turno concluye reponiendo hasta 3 cartas.

6. **`COLOR_THIEF` (Ladrones de Colores — 4 cartas: 1 por color básico):**
   - **Objetivo:** `{ targetPlayerId, targetSlotId }` de un rival cuyo `organ.color === card.color`, siempre que el jugador activo no posea ya un órgano de ese color.
   - **Efecto:** Traslada el `OrganSlot` completo (incluyendo órganos `'IMMUNIZED'`) al cuerpo del jugador activo.
   
---

## 9. Salas Grandes (7 a 12 Jugadores) y Mazo Doble Automático

### 9.1. Límite Parametrizable y Activación del Mazo Doble
- `room:create` acepta `maxPlayers?: number` (entero entre `2` y `12`, default `6`).
- La validación de cupo en `room:join` compara contra `gameState.config.maxPlayers`.
- Al iniciar una partida (`game:start`) o revancha (`game:rematch`), el servidor calcula `deckMultiplier` según la cantidad real de jugadores conectados que arrancan la partida:
  - **2 a 6 jugadores:** `deckMultiplier = 1` (mazo simple: `68`, `80`, `101` o `113` cartas).
  - **7 a 12 jugadores:** `deckMultiplier = 2` (mazo doble automático: `136`, `160`, `202` o `226` cartas).
- Si en una revancha la cantidad de jugadores conectados baja a 6 o menos, `deckMultiplier` vuelve automáticamente a `1`.

### 9.2. Generación de Mazo Doble (`createDeck`)
- `createDeck(expansions?: ExpansionId[], deckMultiplier?: 1 | 2)` mantiene intactos los `id` de la primera copia.
- Cuando `deckMultiplier === 2`, concatena una segunda copia exacta del mazo configurado agregando el **sufijo `-d2`** a cada `id` (`${card.id}-d2`), preservando todos los prefijos existentes (como `hw-` para Halloween) y garantizando unicidad global de identificadores.

### 9.3. Interacciones con Cartas Únicas Duplicadas
- **Órganos únicos (`MULTICOLOR`, `BIONIC`, `MUTANT`):** Aunque existan 2 copias en el mazo doble, la regla de unicidad de color en `body` se mantiene sin cambios (ningún jugador puede tener dos órganos del mismo color en su cuerpo).
- **Dos cartas `TRICK_OR_TREAT` simultáneas (`HALLOWEEN` + 7–12 jugadores):** Dos jugadores distintos pueden portar simultáneamente un `trickOrTreatCard`. Si un portador cura, vacuna o inmuniza un órgano de otro jugador que **ya tiene** `trickOrTreatCard !== null`, la acción sobre el órgano se ejecuta normalmente pero `trickOrTreatCard` **no se transfiere** (evitando sobrescribir o perder ninguna carta; el portador conserva la suya hasta ayudar a un rival con `trickOrTreatCard === null`).

### 9.4. Bifurcación de Interfaz en Cliente
- Para partidas de **2 a 6 jugadores (`opponents.length <= 5`)**, el tablero mantiene el diseño y espaciado originales sin cambios.
- Para partidas de **7 a 12 jugadores (`opponents.length >= 6`)**, la zona de rivales adopta un layout compacto (grilla densa en escritorio y desplazamiento horizontal en móvil) sin alterar el cuerpo ni la mano del jugador activo.