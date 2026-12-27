// The app window, and the messages and new windows of robot web pages in it.
import type { FrameMode } from '../titlebar.ts';

/** A message (alert or confirm) of a robot web page, which waits for the answer. */
export interface GuestDialog {
  id: number;
  /** The page's webContents id. */
  guest: number;
  /** confirm: OK or Cancel.  Else alert: OK alone. */
  asks: boolean;
  message: string;
  /** Not the page's first one since it loaded, or soon after its last one: offer to stop them. */
  repeated: boolean;
}

/** The app window's frame and state ('window.state' events carry the same object). */
export interface WindowState {
  frame: FrameMode;
  maximized: boolean;
  fullScreen: boolean;
  focused: boolean;
}

/** A new window of a robot web page that was not opened. */
export interface PagePopup {
  /**
   * noClick: nobody clicked; another: the click already opened a window; blank: it has no address yet; form: it carries
   * the data of a form; blocked: not a web page.
   */
  why: 'noClick' | 'another' | 'blank' | 'form' | 'blocked';
  /** The address the person may still open. */
  url: string | null;
  /** The page's own address. */
  page: string;
}
