// Italian dictionary: source of truth for the translation key type.
import common from './common';
import app from './app';
import lobby from './lobby';
import bottomBar from './bottomBar';
import tv from './tv';
import playerDrawer from './playerDrawer';
import dmPanel from './dmPanel';
import combat from './combat';
import recap from './recap';
import stage from './stage';
import map from './map';
import worldGraph from './worldGraph';
import worldSidebar from './worldSidebar';
import entityInspect from './entityInspect';
import entityEditor from './entityEditor';
import prepStudio from './prepStudio';
import aiSettings from './aiSettings';
import characterCreator from './characterCreator';
import remote from './remote';

const it = {
  common,
  app,
  lobby,
  bottomBar,
  tv,
  playerDrawer,
  dmPanel,
  combat,
  recap,
  stage,
  map,
  worldGraph,
  worldSidebar,
  entityInspect,
  entityEditor,
  prepStudio,
  aiSettings,
  characterCreator,
  remote,
} as const;

export type ItDictionary = typeof it;

export default it;
