package local.voxfix.debug

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EnglishCompletionTest {
    @Test fun prefixCompletionOnlyAppendsTheSuffix() {
        val plan = EnglishCompletion.plan("hell", "hello")
        assertEquals("o", plan?.append)
        assertEquals("", plan?.replace)
    }

    @Test fun uppercasePrefixAppendsUppercaseSuffix() {
        val plan = EnglishCompletion.plan("HELL", "HELLO")
        assertEquals("O", plan?.append)
        assertEquals("", plan?.replace)
    }

    @Test fun exactPrefixIsANoOp() {
        assertNull(EnglishCompletion.plan("hell", "hell"))
    }

    @Test fun caseChangeFallsBackToReplacement() {
        val plan = EnglishCompletion.plan("heLL", "hello")
        assertEquals("", plan?.append)
        assertEquals("hello", plan?.replace)
    }

    @Test fun invalidCandidatesAreIgnored() {
        assertNull(EnglishCompletion.plan("", "hello"))
        assertNull(EnglishCompletion.plan("hell", ""))
        assertNull(EnglishCompletion.plan("hell", "hello world"))
        assertNull(EnglishCompletion.plan("hell", "hello!"))
    }
}
