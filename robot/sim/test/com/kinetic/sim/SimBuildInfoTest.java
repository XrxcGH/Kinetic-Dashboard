// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The simulator's build info has the fields of kinetic.gradle's: no person and no computer. */
public class SimBuildInfoTest {
    @Test
    public void itNamesNoPersonAndNoComputer() throws Exception {
        String json = new String(SimFiles.buildInfo(null), "UTF-8");
        assertTrue(json, json.contains("\"commit\""));
        assertFalse(json, json.contains("\"user\""));
        assertFalse(json, json.contains("\"host\""));
    }
}
