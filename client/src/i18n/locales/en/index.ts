// English dictionary. Its type is derived from the Italian one: a missing key
// or an extra key in any English namespace is a type error.
import type { ItDictionary } from '../it';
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

const raw = {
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

type Raw = typeof raw;

/** Same namespaces and keys as Italian (all required), and no key Italian does not have. */
export type EnDictionary = {
  [NS in keyof ItDictionary]: { [K in keyof ItDictionary[NS]]: string } & {
    [K in Exclude<keyof Raw[NS & keyof Raw], keyof ItDictionary[NS]>]: never;
  };
} & { [NS in Exclude<keyof Raw, keyof ItDictionary>]: never };

const en: EnDictionary = raw;

export default en;
