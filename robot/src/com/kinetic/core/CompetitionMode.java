// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;

/** Competition mode: the votes that turn it on, the flag file, and the switch that stops and restarts the server. */
final class CompetitionMode {
    private final KineticCore core;
    /** Guards a change of votes and off together. start() takes it while it holds the core's lock, never the reverse. */
    private final Object competitionLock = new Object();
    volatile boolean off;
    /** The sources that turned it on: a mask of VOTE_CODE, VOTE_FILE, and VOTE_APP. */
    private volatile int votes;
    volatile File competitionFlagFile;
    volatile boolean appWroteFlagFile;

    CompetitionMode(KineticCore core) {
        this.core = core;
    }

    /** See {@link KineticCore#competitionSources}. */
    List<String> competitionSources() {
        int v = votes;
        List<String> out = new ArrayList<String>();
        if ((v & KineticCore.VOTE_CODE) != 0) out.add("code");
        if ((v & KineticCore.VOTE_FILE) != 0) out.add("file");
        if ((v & KineticCore.VOTE_APP) != 0) out.add("app");
        return out;
    }

    /** See {@link KineticCore#setCompetitionVote}. */
    void setCompetitionVote(int mask, boolean on) {
        try {
            int before, after;
            synchronized (competitionLock) {
                before = votes;
                after = on ? (before | mask) : (before & ~mask);
                if (after == before) return;
                votes = after;
                off = after != 0;
            }
            // outside competitionLock: start() and stop() lock this core (start() takes competitionLock inside it)
            if (before == 0 && after != 0) {
                onCompetitionOn();
            } else if (before != 0 && after == 0) {
                onCompetitionOff();
            }
        } catch (Throwable t) {
            core.logInternal("error", "Competition mode switch failed: " + t);
        }
    }

    /** See {@link KineticCore#checkCompetitionFlagFile}. */
    void checkCompetitionFlagFile() {
        try {
            File f = competitionFlagFile;
            if (f == null) return;
            int v = votes;
            if (f.exists()) {
                if ((v & KineticCore.VOTE_FILE) == 0) setCompetitionVote(KineticCore.VOTE_FILE, true);
            } else {
                int clear = KineticCore.VOTE_FILE | (appWroteFlagFile ? KineticCore.VOTE_APP : 0);
                if ((v & clear) != 0) {
                    appWroteFlagFile = false;
                    setCompetitionVote(clear, false);
                }
            }
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot check the competition flag file: " + t);
        }
    }

    /** See {@link KineticCore#writeCompetitionFlag}. */
    boolean writeCompetitionFlag(boolean on) {
        File f = competitionFlagFile;
        boolean ok = false;
        if (on) {
            ok = writeCompetitionFlagFileOnly();
        } else if (f != null) {
            try {
                ok = !f.exists() || f.delete();
            } catch (Throwable t) {
                core.logInternal("warn", "Cannot delete the competition flag file " + f + ": " + t);
            }
        }
        if (on && ok) {
            setCompetitionVote(KineticCore.VOTE_FILE, true);
        } else if (!on && ok) {
            appWroteFlagFile = false;
            setCompetitionVote(KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        }
        return ok;
    }

    /** Creates the flag file (votes unchanged). True when it exists afterward. */
    boolean writeCompetitionFlagFileOnly() {
        File f = competitionFlagFile;
        if (f == null) return false;
        try {
            File dir = f.getParentFile();
            if (dir != null && !dir.isDirectory()) dir.mkdirs();
            if (!f.exists()) {
                FileOutputStream fo = new FileOutputStream(f);
                try {
                    fo.write(("Kinetic competition mode: while this file exists, the Kinetic server does not run.\n"
                            + "Delete it (Driver Station OpMode \"Kinetic Competition Mode\", or adb shell rm "
                            + f.getAbsolutePath() + ") to turn Kinetic back on.\n").getBytes(WsCodec.UTF8));
                } finally {
                    fo.close();
                }
            }
            return f.exists();
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot write the competition flag file " + f + ": " + t);
            return false;
        }
    }

    private void onCompetitionOn() {
        core.tests.stopAllTests("Competition mode is on: tests never run during competition (R704).");
        core.logInternal("warn", "Kinetic competition mode is on (sources: "
                + KineticCore.joinList(competitionSources()) + "); the Kinetic server "
                + (core.running ? "stops" : "does not run"));
        if (!core.running) return;
        core.broadcaster.broadcast(competitionJson(), false);
        final int g = core.generation;
        Io.daemon("kinetic-competition", new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(KineticCore.COMPETITION_CLOSING_MS);
                } catch (InterruptedException ignored) {
                }
                synchronized (core) {
                    if (off && core.generation == g && core.running) core.stop();
                }
            }
        });
    }

    private void onCompetitionOff() {
        core.logInternal("info", "Kinetic competition mode is off");
        core.restartAfterCompetition();
    }

    private String competitionJson() {
        File f = competitionFlagFile;
        String path = null;
        try {
            if (f != null && f.exists()) path = f.getAbsolutePath();
        } catch (Throwable ignored) {
        }
        return Json.write(Json.obj("t", "competition", "enabled", true, "sources", competitionSources(),
                "closingInMs", KineticCore.COMPETITION_CLOSING_MS, "flagFile", path, "message",
                "Competition mode is on: the Kinetic server stops so only the Driver Station talks to the robot"
                        + " (FTC rules R704 and R904)."));
    }
}
