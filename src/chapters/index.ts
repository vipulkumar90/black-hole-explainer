/**
 * The interactive body of each story chapter, keyed by chapter id.
 * A chapter with no entry yet shows the "coming soon" line, so the site stays shippable while they are built.
 * Each body renders the chapter's text and its widget; the title, label and teaser come from StoryPage.
 */

import type { ComponentType } from 'react'
import type { ChapterId } from '../content/chapters'
import { Disk } from './Disk'
import { Escape } from './Escape'
import { Falling } from './Falling'
import { Formation } from './Formation'
import { Hawking } from './Hawking'
import { Horizon } from './Horizon'
import { Lensing } from './Lensing'
import { Myths } from './Myths'
import { Real } from './Real'
import { Time } from './Time'

export const CHAPTER_BODIES: Partial<Record<ChapterId, ComponentType>> = {
  escape: Escape,
  formation: Formation,
  horizon: Horizon,
  lensing: Lensing,
  disk: Disk,
  time: Time,
  falling: Falling,
  real: Real,
  hawking: Hawking,
  myths: Myths,
}
