// The manual: how sound design works in OVERTONE, what each control is for, how
// working sound designers get particular results, and worked recipes that can
// be played and added to the library. The numbers in it come from the sources
// listed at its end (see js/model/recipes.js for the list).

import { h, button, toast, keyText } from './dom.js';
import { recipes, SOURCES } from '../model/recipes.js';
import { pitchName } from '../model/song.js';

const cite = (...keys) => keys.map((k) => `<a class="cite" data-src="${k}" title="${SOURCES[k][0].replace(/"/g, '&quot;')}">source</a>`).join(' ');

// Each section: [id, title, html]. Plain HTML written here, nothing from outside.
const SECTIONS = [
  [
    'idea',
    'The idea',
    `
<p class="lead">Every sound in OVERTONE is a stack of sine waves. A sine wave is the plainest sound there is: one frequency, nothing else. Stack several at different frequencies and strengths and the ear stops hearing them separately and hears one sound with a <em>colour</em>.</p>
<p>So there are only three questions to answer for any sound you want:</p>
<ol>
  <li><b>Which sine waves, and how strong is each?</b> This is the <b>Overtones</b> card. It decides whether the sound is hollow, buzzy, mellow or metallic.</li>
  <li><b>How does that change while the note lasts?</b> These are the curves: <b>Loudness shape</b> for the whole sound, and a fade of its own for any single overtone. This decides whether it is a pluck, a bow, a hit or a breath, and it matters more than most people expect.</li>
  <li><b>What else is in there that is not a steady tone?</b> The <b>Noise</b> layer (breath, scrape, thud), the <b>Body</b> (the box the instrument is built into), wobble, and the room.</li>
</ol>
<p>Everything else on the Sounds screen is a faster way of doing one of those three things. The Filter turns many overtones down at once. Layers copies the whole stack slightly out of tune. Vibrato moves every frequency together.</p>
<p>Two habits will get you further than any single setting. <b>Hold a note while you change things</b>: every control is heard at once. And <b>watch the three pictures</b> on the Picture card, because they show you what you just did: the wave your overtones add up to, the live signal, and its frequencies from low to high.</p>
<div class="note">Open <b>Starters</b> on the Sounds screen, or the <a data-go="recipes">Recipes</a> here, and take a finished sound apart. Turn one thing off at a time and listen to what goes missing. It is the fastest way to learn what each part contributes.</div>
`,
  ],
  [
    'path',
    'What happens to a note',
    `
<p>When you press a key, this is what the app does, in this order. Knowing the order tells you which control to reach for.</p>
<div class="path">
  <span><b>Overtones</b><i>each sine at its own frequency and strength</i></span>
  <span><b>× its own fade</b><i>if that overtone has one, plus High fade</i></span>
  <span><b>+ Noise</b><i>hiss through its own filter and curve</i></span>
  <span><b>Filter</b><i>cuts a whole range</i></span>
  <span><b>× Loudness shape</b><i>and tremolo, and how hard you played</i></span>
  <span><b>Body</b><i>fixed peaks, the same for every note</i></span>
  <span><b>Echo, Room</b><i>space around it</i></span>
</div>
<ul>
  <li><b>Pitch</b> (vibrato, swoop, glide) moves every overtone together before any of this.</li>
  <li><b>Layers</b> makes up to seven copies of the overtone stack, each a little out of tune, at the first step.</li>
  <li>The <b>Filter</b> follows the note if you turn up “Follow pitch”. The <b>Body</b> never does: it is the one part of the sound that stays at the same frequencies whatever you play. That difference is the reason both exist.</li>
  <li>Noise goes through the Filter and the Body as well, so breath and bow noise take on the instrument’s colour.</li>
</ul>
<p>Limits worth knowing: 64 overtones a sound, 7 layers, 32 notes at once. An overtone that would land above about 22 kHz for the note you are playing is switched off (its bar turns grey), so a sound gets simpler as you play higher, as real instruments do.</p>
`,
  ],
  [
    'ear',
    'What the ear listens for',
    `
<p>These are the findings that sound designers lean on. Each one tells you where to spend your effort.</p>
<h3>The start of the note carries a lot of the identity</h3>
<p>Cut the first fraction of a second off a recorded instrument and listeners find it harder to say what it is ${cite('timbre')}. Measured attack times for blown and bowed instruments run from about 15 ms to well over 100 ms, shortest for reeds and brass, longest for strings and flute ${cite('attack')}. A violin that starts instantly sounds like an organ; an organ that swells in sounds like strings. <b>Get the first 100 ms right before anything else.</b></p>
<h3>Real sounds never hold still</h3>
<p>When Risset analysed trumpet tones in the 1960s, the result that mattered was that the mix of overtones changes all through the note: the high ones arrive later than the low ones, and there are more of them the louder the note is ${cite('fmBrass', 'brass')}. A fixed set of bars at a fixed strength, however carefully drawn, sounds like a machine. Here that means: give the important overtones their own fades, use High fade, and turn up “Soft is duller”.</p>
<h3>Loudness is heard in ratios, not amounts</h3>
<p>The ear compares strengths by ratio, which is what decibels measure. Halving a bar’s height is 6 dB down, clearly quieter but nowhere near gone. A bar one tenth high is 20 dB down and still plainly audible in the mix. One hundredth is 40 dB down and still shapes the colour. The smallest change you can hear is about 1 dB, roughly a tenth of a bar’s height ${cite('jnd')}. So small bars matter, and nudging a tall bar slightly does nothing.</p>
<h3>Two close frequencies beat</h3>
<p>Two sines a few hertz apart are heard as one tone that throbs, at a rate equal to the difference: 220 and 222 Hz throb twice a second ${cite('beats')}. Wider apart the throb turns into roughness, and wider still into two notes. Slow beating is what makes bells shimmer, pianos sing and string sections sound big. You get it from Layers, or by tuning one overtone a hair off another.</p>
<h3>Instruments have fixed resonances</h3>
<p>A violin’s body, a guitar’s box and a singer’s mouth each boost certain frequency bands, and those bands stay put while the notes move through them ${cite('violinBody', 'vowels')}. This is why a sound whose overtone strengths are identical on every key sounds fake when you play a tune on it: on a real instrument the 3rd overtone is strong on one note and weak on the next, depending on where it lands. The Body card is for this.</p>
<h3>The ear fills in a missing bottom note</h3>
<p>Play overtones at 200, 300 and 400 Hz with nothing at 100 Hz and people still hear a note at 100 Hz ${cite('missing')}. Bells and kettledrums rely on it; so does bass on small speakers. You can remove the first bar entirely and keep the pitch.</p>
<h3>Low notes need more level</h3>
<p>Hearing is most sensitive between 2 and 5 kHz and falls away steeply below about 100 Hz ${cite('loudness')}. A bass sound with the same Volume as a lead will seem quieter. Bright overtones on a bass sound are what make it audible at all on a phone.</p>
`,
  ],
  [
    'method',
    'A method for any sound',
    `
<p>Work in this order. Each step is audible by itself, so you always know whether the last change helped.</p>
<ol class="steps">
  <li><b>Decide how it starts and ends.</b> Before touching a bar, set the Loudness shape. Is it struck or plucked (instant start, no hold point, fades by itself)? Blown or bowed (a start of 30 to 150 ms, a hold point, a short release)? A pad (slow in, slow out)? With one sine and the right shape the sound is already recognisably the right <em>kind</em> of thing.</li>
  <li><b>Choose the overtone recipe.</b> Start from the nearest of the four buttons. <b>Saw</b> (every overtone, each 1/n as strong) for anything bowed, brassy or buzzy. <b>Square</b> (odd ones only) for hollow and woody. <b>Triangle</b> (odd ones falling fast) for soft and flute-like. <b>Sine</b> and add by hand for bells. Then Brighter or Darker until the colour is roughly right.</li>
  <li><b>Decide whether the overtones are in tune.</b> Exact multiples sound like one smooth note: strings, winds, voices. Off the multiples sounds like metal or wood being hit. A little Stretch gives stiffness (piano). Dragging individual overtones in the tuning strip gives bells and bars.</li>
  <li><b>Make it change over time.</b> Turn up High fade so the top dies first, or give the two or three most important overtones their own fades. For brass, make the high ones arrive late. This step is what separates “a waveform” from “an instrument”.</li>
  <li><b>Add the part that is not a tone.</b> Almost every real instrument makes a noise as the note starts: a hammer, a pick, a breath, a bow catching. Add the Noise layer with a curve only a few hundredths of a second long, and filter it to suit (low for a thud, high for a tick, a band for breath). For blown and bowed sounds, let a little of it hold under the note.</li>
  <li><b>Give it a body.</b> If you are after an instrument or a voice, choose a Body. If the sound has to work across several octaves, this is what will make the low and high notes sound like the same instrument.</li>
  <li><b>Give it life.</b> Delayed vibrato for anything played by a person with breath or a bow. Layers for anything that is really several players or several strings. Tremolo for a motor or a slow pulse.</li>
  <li><b>Make it respond.</b> “Soft is quieter” and “Soft is duller”, so the same sound can be played gently and hard. Then Room, last, and less than you think.</li>
  <li><b>Test it as music.</b> Play it low, middle and high; play a tune; play chords. A sound that is perfect on one key and wrong on the others usually needs “Follow pitch”, a Body, or fewer overtones.</li>
</ol>
`,
  ],
  [
    'controls',
    'Every control, in depth',
    `
<h3>Overtones</h3>
<p>Each bar is one sine wave. Bar 1 is the note itself; bar 2 is twice its frequency (an octave up); bar 3 three times (an octave and a fifth); bar 4 two octaves; bar 5 two octaves and a third. The pattern of heights is the colour.</p>
<table>
  <tr><th>Pattern</th><th>Sounds</th><th>Found in</th></tr>
  <tr><td>Bar 1 alone</td><td>Pure, dull, a whistle</td><td>High flute notes, tuning forks</td></tr>
  <tr><td>A few bars, falling fast</td><td>Mellow, round</td><td>Flute, soft horn, marimba</td></tr>
  <tr><td>Every bar, each 1/n as tall (Saw)</td><td>Bright, buzzy, full</td><td>Bowed strings, brass ${cite('waves')}</td></tr>
  <tr><td>Odd bars only, 1/n (Square)</td><td>Hollow, woody</td><td>Clarinet in its low register ${cite('clarinet')}</td></tr>
  <tr><td>Odd bars only, 1/n² (Triangle)</td><td>Soft but not dull</td><td>A string plucked in the middle ${cite('sosPluck')}</td></tr>
  <tr><td>Strong bars high up, weak bar 1</td><td>Nasal, reedy, thin</td><td>Oboe, muted brass</td></tr>
  <tr><td>Bars off their multiples</td><td>Metallic, bell-like, clangorous</td><td>Bells, bars, drums</td></tr>
</table>
<ul>
  <li><b>Drag across the bars</b> to draw. <b>Drag in the strip underneath</b> to tune one overtone off its multiple (the number shows its exact multiple; double-click to put it back).</li>
  <li><b>Brighter / Darker</b> tilt the whole set by 3 dB per octave a click. Three clicks of Darker turn a saw into something close to a string pad.</li>
  <li><b>Odd only</b> silences bars 2, 4, 6…: instant clarinet.</li>
  <li><b>Fill up</b> rescales so the tallest bar is full height. It does not change the sound, only gives you room to draw.</li>
  <li><b>How many</b>: more overtones is brighter and more detailed. 8 is plenty for mellow sounds, 24 to 32 for bright ones. Bass notes need more than treble notes, because their overtones are closer together and more of them fall in the range you can hear.</li>
  <li><b>Stretch</b> pushes each overtone sharp, more the higher it is, the way a stiff string does: overtone n moves to n × √(1 + B n²). The read-out is B × 1000. Piano strings in the low octaves measure about 0.1 to 1 ${cite('pianoB', 'inharm')}; above 3 it is a metal bar.</li>
  <li><b>High fade</b> makes every overtone die away faster than the one below it, in proportion to how far above bar 1 it is. Around 1 the note mellows over a second like a guitar; at 3 or more it is a dull thud after a bright tick.</li>
</ul>
<h3>Selected overtone</h3>
<ul>
  <li><b>Frequency</b>: the exact multiple. Typing 2.76 here is how you build a bar or a bell.</li>
  <li><b>Left-right</b>: put different overtones on different sides for a wide sound that is still one note. Odd ones slightly left and even ones slightly right is a classic.</li>
  <li><b>Starting point</b>: where in its cycle the sine begins. It changes the wave picture, and it changes how sharp the very first instant is, but you can barely hear it otherwise. Leave it alone.</li>
  <li><b>Its own fade over time</b>: the most powerful control on the screen. An overtone with a fade of a tenth of a second is a “ping” at the start of the note. Give it a hold point and a slow rise and it is a harmonic that swells in late. Overtones that have their own fade show a white dot under the bar.</li>
</ul>
<h3>Loudness shape</h3>
<p>Left edge is the moment the key goes down. Drag points; double-click to add or remove one; “Bend” curves the line into the selected point.</p>
<table>
  <tr><th>You want</th><th>Draw</th></tr>
  <tr><td>Hit, pluck, bell, drum</td><td>Straight up in 1 to 5 ms, then one long fall to nothing. No hold point. Bend the fall so it drops fast and then lingers: that is how real things die away.</td></tr>
  <tr><td>Organ</td><td>Straight up, hold at the top, release under 50 ms.</td></tr>
  <tr><td>Wind, bowed string, voice</td><td>Up over 30 to 150 ms, a slight settle, hold. Release 100 to 300 ms.</td></tr>
  <tr><td>Pad</td><td>Up over 300 ms or more, hold, release 700 ms or more ${cite('pad')}.</td></tr>
  <tr><td>Piano</td><td>Straight up, a fast fall for the first second or so, then a much slower one ${cite('weinreich')}.</td></tr>
  <tr><td>Swell or reverse</td><td>A long slow rise ending in the hold point.</td></tr>
</table>
<ul>
  <li><b>Hold here</b> is the difference between an instrument you sustain and one you strike. With a hold point the curve stops there while the key is down. Without one it runs to the end no matter how long you hold.</li>
  <li><b>Release</b> is how long the sound takes to die after you let go. Too short and notes are choppy; too long and fast passages smear.</li>
  <li>If you hear a <b>click</b> at the start, the first point is not at zero or the rise is under a millisecond. A click is sometimes what you want (organ, kick).</li>
</ul>
<h3>Noise</h3>
<p>Hiss, shaped. Three decisions: how much, which frequencies, and when.</p>
<table>
  <tr><th>For</th><th>Filter</th><th>Curve</th></tr>
  <tr><td>Hammer or mallet thud</td><td>Keep lows, 500 to 1500 Hz</td><td>20 to 30 ms, then nothing</td></tr>
  <tr><td>Pick or finger click</td><td>Keep lows, 2 to 5 kHz</td><td>10 to 20 ms</td></tr>
  <tr><td>Breath (flute, voice)</td><td>Keep a band, 2 to 3 kHz</td><td>High at the start, then a low hold</td></tr>
  <tr><td>Bow hair</td><td>Keep a band, 3 to 4 kHz, Pink</td><td>Low hold for the whole note</td></tr>
  <tr><td>Snare wires</td><td>Keep highs, above 1.5 kHz</td><td>0.15 to 0.25 s fall</td></tr>
  <tr><td>Hi-hat, shaker</td><td>Keep highs, above 6 kHz</td><td>50 ms closed, 0.5 s open</td></tr>
</table>
<p><b>Kind.</b> Seven sorts of noise ${cite('noiseColors')}:</p>
<table>
  <tr><th>Kind</th><th>What it is</th><th>Sounds like</th></tr>
  <tr><td>White</td><td>Equal energy at every frequency</td><td>Bright hiss: snares, cymbals, a consonant “sh”</td></tr>
  <tr><td>Pink</td><td>3 dB less every octave up</td><td>Softer, balanced to the ear: breath, bows, steady rain</td></tr>
  <tr><td>Brown</td><td>6 dB less every octave up</td><td>Deep rumble: surf, thunder, a far-off engine</td></tr>
  <tr><td>Blue</td><td>3 dB more every octave up</td><td>Airy: steam, the top of a breath</td></tr>
  <tr><td>Violet</td><td>6 dB more every octave up</td><td>Thin sizzle: a hi-hat’s very top</td></tr>
  <tr><td>Crackle</td><td>Separate clicks at random moments; set with “Per second”</td><td>A few: a record or a fire. Hundreds: rain</td></tr>
  <tr><td>Stepped</td><td>A random level held in steps; “Per second” sets the steps</td><td>Old game consoles, which clocked a random on-off pattern at fixed rates ${cite('nesNoise')}</td></tr>
</table>
<p><b>Which frequencies.</b></p>
<ul>
  <li><b>Sharpness</b> up on “Keep a band” narrows hiss into a whistle.</li>
  <li><b>Follows note</b> moves the filter with the key you play. At 1 the noise has a pitch of its own: breath across a bottle, wind in a pipe. “Around” is then where it sits for middle C.</li>
  <li><b>Starts away by</b> and <b>Slide takes</b> move the filter during the note. Start above and slide down: a cymbal or snare going dull as it fades. Start below and slide up: a wave breaking, a whoosh.</li>
</ul>
<p><b>How it moves.</b></p>
<ul>
  <li><b>Buzz with note</b> chops the noise once per cycle of the note. This is what real bows and breathy voices do: a bow only hisses during the instant the string slips, so its noise arrives in bursts in time with the vibration, and steady hiss added to a string tone sounds stuck on ${cite('pulsedNoise')}. Turn it up and the noise fuses with the tone.</li>
  <li><b>Unsteady</b> lets the loudness wander at random. Slow (under 1 Hz): gusts of wind. Faster (4 to 8 Hz): an uneven breath.</li>
  <li><b>Stereo width</b> gives each ear its own noise, so it surrounds you. Keep it at 0 for clicks and thuds that should sit in the centre.</li>
  <li>Noise that is too loud makes a sound cheap; noise that is absent makes it sterile. Set it so you only notice when you turn it off.</li>
</ul>
<p>The recipes under “Noise and weather” (wind, surf, rain, record crackle, a game-console explosion, a blown pipe) are made of noise alone.</p>
<h3>Pitch</h3>
<ul>
  <li><b>Vibrato</b> is measured in cents (100 = one semitone). Violinists use around 30 cents at about 6 Hz; solo singers can be 50 to 100; choir singers nearer 10 ${cite('vibrato', 'violinAc')}. Past 7 Hz it sounds nervous, under 4.5 Hz seasick.</li>
  <li><b>Starts after / Fades in</b>: players do not wobble from the first instant. 0.2 to 0.4 s of straight tone first is what makes vibrato sound human.</li>
  <li><b>Glide</b> slides from the previous note. 30 to 60 ms is a singing legato bass; a third of a second is a theremin.</li>
  <li><b>Pitch swoop</b> is a curve in semitones. A big fast drop is a kick drum. A couple of semitones over the note is a tom or an acoustic bass drum ${cite('sosKick')}. A fraction of a semitone upward over 50 ms is brass finding its note ${cite('sosBrass')}.</li>
</ul>
<h3>Filter</h3>
<p>The Filter turns a whole region of overtones down together, 12 dB for every octave past the frequency you set. Use it for changes over time and across the keyboard, which bars cannot do.</p>
<ul>
  <li><b>Keep lows</b> is the common one. Low “Around” is dull and distant; high is open.</li>
  <li><b>Sharpness</b> adds a peak at the edge. Around 2 it gives a rounded “bow” to a pluck; above 6 it whistles.</li>
  <li><b>Follow pitch</b> at 0 means the cut stays at one frequency: low notes sound bright and high notes dull, the way a flute behaves ${cite('sosFlute')}. At 1 the cut moves with the note, so every key has the same colour.</li>
  <li><b>Sweep it over time</b> moves the cut by the number of octaves in “Sweep range”, following the curve. A curve that falls in a quarter of a second with a range of +4 is a synth pluck. One that rises over half a second is “wow”.</li>
  <li>“Soft is duller” also lowers this cut for gentle notes.</li>
</ul>
<h3>Movement and thickness</h3>
<ul>
  <li><b>Tremolo</b> wobbles loudness. A little at 5 Hz reads as breath; a lot at 4 to 6 Hz is a vibraphone motor or an electric piano.</li>
  <li><b>Layers</b> copies the whole sound, and <b>Detune</b> spreads the copies up to that many cents either side of the note. 2 layers and 1 to 3 cents is a piano’s paired strings. 3 layers and 8 cents is a warm pad. 5 and 12 is a string section. 7 and 15 to 25 is a supersaw ${cite('supersaw')}.</li>
  <li><b>Width</b> spreads the copies between the speakers.</li>
  <li>Layers multiply the work: 7 layers of 64 overtones is 448 sine waves a note. If chords crackle, use fewer overtones or layers.</li>
</ul>
<h3>Touch and space</h3>
<ul>
  <li><b>Soft is quieter</b> at 0 is an organ (every note the same). At 0.7 to 0.9 it is a piano.</li>
  <li><b>Soft is duller</b> is what makes a sound feel played. On brass and piano, turn it most of the way up ${cite('brass')}.</li>
  <li><b>Room</b> puts the sound in a hall. Bells, choirs and pads want a lot; basses and kicks want none.</li>
  <li><b>Echo</b> is a distinct repeat: Echo time is the gap, Echo repeats is how many times it bounces.</li>
</ul>
`,
  ],
  [
    'effects',
    'How to get a particular effect',
    `
<table class="wide">
  <tr><th>To make it…</th><th>Do this</th></tr>
  <tr><td>Brighter</td><td>Brighter button; more overtones; raise the Filter; a Body peak around 3 kHz (“Presence”).</td></tr>
  <tr><td>Warmer, darker</td><td>Darker button; fewer overtones; Filter “Keep lows” around 1 to 2 kHz.</td></tr>
  <tr><td>Hollow</td><td>Odd only.</td></tr>
  <tr><td>Nasal, reedy</td><td>Lower bars 1 and 2 and raise 3 to 6; or a sharp Body peak between 1 and 2 kHz.</td></tr>
  <tr><td>Thin</td><td>Lower the first bar or two; Filter “Keep highs”.</td></tr>
  <tr><td>Fat</td><td>Layers 2 to 3 with a little detune; raise bar 1; add an overtone at 0.5 × for an octave below.</td></tr>
  <tr><td>Metallic, bell-like</td><td>Tune overtones off their multiples (see the bell and bar recipes); give each its own fade.</td></tr>
  <tr><td>Glassy</td><td>Few overtones, high ones off-multiple, long fades, a lot of Room.</td></tr>
  <tr><td>Wooden</td><td>Off-multiple overtones with very short fades (under 0.15 s), a low noise thump, a short overall fade.</td></tr>
  <tr><td>Punchy</td><td>Instant attack; a noise click of a few milliseconds; a pitch swoop a few semitones down in under 30 ms.</td></tr>
  <tr><td>Soft-edged</td><td>Lengthen the attack to 30 ms or more; remove the noise click.</td></tr>
  <tr><td>Breathy</td><td>Noise, “Keep a band” at 2 to 3 kHz, held at a low level under the note.</td></tr>
  <tr><td>Like a voice</td><td>Saw recipe, then a vowel Body. Vibrato after a delay.</td></tr>
  <tr><td>Like it is in a box</td><td>A Body with two or three sharp peaks between 200 Hz and 1 kHz.</td></tr>
  <tr><td>Alive, less mechanical</td><td>Delayed vibrato; a little tremolo; Layers 2 at 2 to 4 cents; “Soft is duller” up.</td></tr>
  <tr><td>Shimmering</td><td>Tune one overtone a fraction off another (2.00 and 2.01), or Layers with a small detune. They beat.</td></tr>
  <tr><td>Huge, wide</td><td>Layers 5 to 7, Detune 12 to 25, Width up, Room.</td></tr>
  <tr><td>Far away</td><td>Darker, more Room, slower attack.</td></tr>
  <tr><td>Close, dry</td><td>No Room, a clear noise click, bright.</td></tr>
  <tr><td>Evolving</td><td>Give low and high overtones fades that move in opposite directions, with hold points; or a slow Filter sweep.</td></tr>
  <tr><td>Plucked</td><td>No hold point, High fade around 1, or a Filter sweep falling in a quarter of a second.</td></tr>
  <tr><td>Bowed</td><td>Saw, 80 ms attack, hold, delayed vibrato, Body.</td></tr>
  <tr><td>Blown</td><td>Few overtones, 50 ms attack, breath noise with a puff at the start, Filter not following pitch.</td></tr>
  <tr><td>Struck metal</td><td>Overtones at 1, 2.76, 5.40, 8.93 ×, each fading faster than the last.</td></tr>
  <tr><td>A drum with a note</td><td>Overtones at 1, 1.5, 2, 2.5 × and a low thump.</td></tr>
  <tr><td>A drum without one</td><td>Overtones at 1, 1.59, 2.14, 2.30 ×, all short, plus noise.</td></tr>
</table>
`,
  ],
  ['recipes', 'Recipes', '<p>Each of these is a complete sound built the way the references describe the real instrument. <b>Hear it</b> plays it; <b>Add to my sounds</b> puts an editable copy in your library so you can take it apart. Where a number comes from a measurement or a published recipe, the source is linked; anything marked “to taste” is a starting point.</p><div id="recipe-list"></div>'],
  [
    'orchestra',
    'The orchestra sounds',
    `
<p>The sounds whose names start with <b>Orch</b> are real orchestral instruments: violins, violas, cellos, double bass, a solo violin, full strings, tremolo, pizzicato and spiccato strings, harp, flute, piccolo, oboe, clarinet, bassoon, French horn, trumpet (plain, and with vibrato), trombone, tuba, timpani (single strokes, and rolls), glockenspiel, xylophone, marimba, tubular bells, and <b>Orch Percussion</b>, a kit of 37 unpitched instruments. The song <b>Orchestra demo</b> uses fourteen of them together.</p>
<h3>How they are made</h3>
<p>Each one plays recordings of the real instrument, from the VSCO 2 Community Edition library by Versilian Studios, which is in the public domain. One recording stretched over the whole keyboard sounds false within a few notes, so each instrument has a recording every two to four notes, and each key plays the nearest. Most have a soft and a loud recording of every note (struck instruments up to three strengths): how hard a key is struck picks between them, which changes the tone as well as the loudness, as on the real instrument.</p>
<p>The recordings are in stereo. The library was recorded with two microphones well apart, and they hear an instrument differently enough that adding them into one channel cancels part of the sound; kettledrums, marimba and trumpet lose the most. So both channels are kept, and an instrument sits where it sat in the room.</p>
<p>Every recording was measured before it was used. Its true pitch was read from the sound, because players are never exactly in tune and the library’s octave numbers differ from folder to folder; one clarinet note turned out to be named a semitone higher than what was played. Held notes were levelled, since players swell and sag over a long bow or breath (the violin section took four seconds to reach full strength), and a stretch was found in each that can go round for as long as the key is held. Takes too quiet to stand clear of the hiss in their own file were left out. Finally every recording was set to the same loudness, so an instrument is even from its bottom note to its top. Nothing is added to the recordings: no vibrato, no pitch bend.</p>
<h3>Percussion</h3>
<p><b>Orch Percussion</b> is a drum kit: each key is a different instrument (bass drum, snare drum with and without snares, snare rolls, field and tenor drum, tam-tam, crash and suspended cymbals, tambourine, triangle, cowbell, claves, congas, log drums, guiro, anvil, brake drum, ratchet, sleigh bells, bell tree). In a song a kit track is not shown as a staff or as piano keys but as a <b>grid</b>: one row for each instrument, with its name, and time along the top.</p>
<ul>
<li><b>Click a square</b> to put a strike there. The squares are as wide as the note length chosen in the Note tab (press 4 for eighths, 5 for sixteenths).</li>
<li><b>Click a strike</b> to pick it up; drag it sideways in time or up and down to another instrument. <b>Double-click</b> it, or press Delete, to take it away.</li>
<li><b>Click a name</b> at the left to hear that instrument.</li>
<li>How hard each strike is struck is the bar under it in the Loudness lane; drag the bar. A harder strike is a different recording, not just louder.</li>
<li>Strikes ring out for as long as the instrument does, whatever length the note has. <b>Rolls</b> (snare, tambourine, triangle) are the exception: they are held notes, drawn as bars, and last as long as you make them.</li>
<li>Most instruments have two takes of each strike, played in turn, so repeated strikes do not sound stamped out.</li>
<li>The keys follow the usual drum-machine layout where it has a place for the instrument (36 bass drum, 38 snare, 49 crash, 54 tambourine, 56 cowbell, 75 claves, 81 triangle), so a MIDI keyboard or drum pad plays it as expected.</li>
</ul>
<p>The tuned percussion (timpani, glockenspiel, xylophone, marimba, tubular bells) are ordinary instruments on the staff or piano roll. Their notes also ring out whatever length is written.</p>
<h3>Using them</h3>
<ul>
<li>Stay inside each instrument’s real range (its Recording card says where its recordings run from and to). Outside it the nearest recording is stretched and soon sounds wrong.</li>
<li>How hard a note is struck matters: soft notes are darker as well as quieter.</li>
<li>The held strings come in over a little under a tenth of a second, which takes the scratch off the start of the bow. <b>Fade in</b> on the Recording card sets it: turn it to zero for the bow as it was recorded, or up for a softer start.</li>
<li>Strings come as a held sound, tremolo, pizzicato (plucked) and spiccato (short bounced bow). Use a different instrument for each way of playing, as an orchestral score does.</li>
<li>Each pitched sound also carries a sine-wave copy of one of its middle notes, turned down to nothing. Raise <b>Sine waves</b> on the Recording card to hear the overtones the instrument is made of, and edit them.</li>
<li>The timpani are five drums, tuned where the players left them, each close to half a note off: just above F2, just below B2, between C♯3 and D3, between E3 and F3, and between F♯3 and G3. Every key plays the nearest drum moved to the exact note, so they are in tune, but a note far from all five (below D2, above A3) is a drum played much slower or faster.</li>
</ul>
<h3>What they do not do</h3>
<p>These are plain notes, each starting afresh. There is no true legato (a real player slides or slurs from note to note without a new start), no choice of bow direction, and for the held instruments one take of each note. Libraries that cost hundreds record all of that; this one does not.</p>
`,
  ],
  [
    'recording',
    'Rebuild a sound from a recording',
    `
<p>On the Sounds screen, <b>Record…</b> takes a note straight from the microphone: pick the input, watch the level bar, press Record, play or sing one note, press Stop. The quiet before and after is cut off for you, and you can listen to what was kept before using it. <b>From a file…</b> (or dropping an audio file on the window) does the same with a recording you already have. Either way the app measures a recording of one note and builds the sound for you: the overtones it found, exactly where each is tuned, how strong, and a fade for each one, plus a noise layer for whatever was left over. You then have a real instrument’s recipe to edit.</p>
<h3>The recording itself, or sine waves</h3>
<p>The window asks what the new sound is <b>made from</b>. <b>The recording itself</b> is what a sampler does: your recording is played back faster for higher keys and slower for lower ones, and for a held note a steady stretch of it goes round and round while the key is down. Nothing is lost, so this is the closest to the real thing, and it is the first choice. <b>Sine waves only</b> is the copy built from measured overtones: less lifelike, but every overtone is yours to change. <b>Both together</b> layers them.</p>
<p>Whichever you pick, the sound keeps both. Its <b>Recording</b> card has a level for the recording and a level for the sine waves, so you can blend them or swap over later, along with where the held part goes round, fine tuning, and how long it takes to die away. A recording played far from its own note starts to sound unnatural (too high turns thin and quick, too low turns dull and slow); it holds up best within about an octave either side.</p>
<h3>What the sine-wave copy does</h3>
<ol>
  <li>Finds the note.</li>
  <li>Decides whether the overtones sit on multiples of it (strings, winds, voices) or anywhere (bells, bars, drums).</li>
  <li>Follows each overtone through the recording, measuring its loudness moment by moment and its tuning to a fraction of a cent.</li>
  <li>Takes all of those away from the recording. What remains is breath, scrape and thud: that becomes the Noise layer, with a filter chosen to match it.</li>
  <li>Reduces every loudness track to a few curve points you can drag.</li>
  <li>Picks up vibrato, a sliding pitch (drums) and string stiffness if they are there.</li>
</ol>
<p>This is the method known as “sines plus noise” modelling ${cite('sms')}.</p>
<h3>What to feed it</h3>
<ul>
  <li><b>One note, one instrument.</b> A chord or two instruments at once cannot be separated.</li>
  <li><b>Dry.</b> Reverb and echo get measured as if they were part of the instrument, and smear the fades.</li>
  <li><b>The whole note</b>, from just before it starts until it has died away or been released.</li>
  <li><b>A steady pitch.</b> Vibrato is fine and is measured. A slide or a bend is not, except on drums.</li>
  <li>Up to 12 seconds is used. WAV, AIFF, MP3, M4A and FLAC all work.</li>
</ul>
<h3>Reading the result</h3>
<p>The dialog tells you what it heard and how much of the recording the overtones account for. Above 90% the copy is usually close. Much lower means the recording was noisy, had more than one note, or is a sound that is mostly noise in the first place.</p>
<ul>
  <li><b>Note</b>: the commonest mistake is hearing the note an octave out, or settling on a phantom note for a bell. If the note shown is wrong, choose the right one.</li>
  <li><b>It rings out / holds</b>: whether the sound gets a hold point. A long piano note “rings out”; a flute “holds”.</li>
  <li><b>Overtones sit</b>: forcing “wherever they are” helps with bells and anything metallic that was misread as a string.</li>
  <li><b>▶ Recording</b> and <b>▶ Rebuilt</b> play the two side by side before you keep anything.</li>
</ul>
<h3>What it cannot do</h3>
<ul>
  <li><b>The very first instant.</b> An overtone cannot be measured in less time than a couple of its cycles, so a sharp attack is reconstructed from the overall loudness, and what the overtones miss is given to the noise layer. Hard attacks come out slightly softened ${cite('smsLimits')}.</li>
  <li><b>Sounds that are mostly noise</b> (snares, cymbals, breathy whispers) become shaped noise with a few tones. Recognisable, not identical.</li>
  <li><b>One recording is one note.</b> The copy plays that note’s recipe on every key. A real instrument changes across its range; add a Body, and use “Follow pitch” and “Soft is duller”, to bring some of that back.</li>
  <li><b>Groups</b> (a string section, a choir) are many players beating against each other. Rebuild one player and use Layers.</li>
</ul>
<h3>What to do next</h3>
<ol>
  <li>Compare with the recording, then hold a note and look at the bars: that pattern is the instrument’s recipe.</li>
  <li>Click a few bars and look at their fades. You will usually see the high ones dying faster.</li>
  <li>The Loudness shape now holds the real attack and decay. Lengthen or shorten the note there.</li>
  <li>If the copy sounds too clean, raise the Noise amount a little. If it sounds thin played away from the recorded note, add a Body.</li>
</ol>
`,
  ],
  [
    'body',
    'The Body',
    `
<p>Hold a guitar string in the air and pluck it and you hear almost nothing; the wooden box is what you hear. The box has its own favourite frequencies, set by its size and shape, and it boosts whatever part of the string’s sound lands on them. Those frequencies do not move when you play a different note. A mouth works the same way, and changing its shape is how you change vowel.</p>
<p>The Body card gives a sound up to five such peaks. Each has a frequency, a boost, and a sharpness (narrow peaks ring like a tuned box; wide ones just tilt the tone). The curve shows what the body does to every frequency. Drag the dots; double-click to add or remove one; <b>Amount</b> fades the whole body in and out so you can hear what it contributes.</p>
<h3>The presets and where they come from</h3>
<table>
  <tr><th>Body</th><th>Peaks</th><th>Basis</th></tr>
  <tr><td>Violin</td><td>280, 450, 570 Hz and a broad lift from 2 kHz up (heights fitted to two recorded notes)</td><td>Measured: air mode 278 to 285 Hz, wood modes 424 to 466 and 555 to 574 Hz, “bridge hill” at 2 to 3 kHz ${cite('violinBody', 'violinAc')}</td></tr>
  <tr><td>Acoustic guitar</td><td>100, 200, 400 Hz</td><td>Measured: air mode 92 to 110 Hz, top plate about an octave above ${cite('guitarBody')}</td></tr>
  <tr><td>Cello</td><td>100, 173, 220 Hz and 1.2 kHz</td><td>173 Hz is a measured wood mode; the rest are the violin’s scaled down, an estimate</td></tr>
  <tr><td>Voice: ah, eh, ee, oh, oo</td><td>Five formants each</td><td>Tenor formant frequencies and widths from the Csound table ${cite('vowels')}</td></tr>
  <tr><td>Small wooden box, Nasal tube, Presence</td><td></td><td>General shapes, not measurements</td></tr>
</table>
<p>The sources say where the peaks are. How tall to make them on this instrument is set by judgement, so treat the heights as a starting point.</p>
<h3>Using it</h3>
<ul>
  <li>The body needs something to work on. Use a sound with plenty of overtones (Saw, 24 or more): a peak can only boost what is there.</li>
  <li><b>Vowels</b>: a saw through “Voice: ah” is a singing voice; switch the body and the same buzz says a different vowel. The first two peaks decide the vowel; the upper three give the voice its ring (trained singers have a strong cluster near 3 kHz).</li>
  <li><b>Vibrato and a body together</b> is the real trick of the violin: as the pitch wobbles, each overtone slides up and down the side of a peak and its loudness wobbles with it. You get a shimmer in the tone that vibrato alone never gives.</li>
  <li>Unlike the Filter, the body never follows the note. Play a scale and listen to different overtones lighting up on each note: that unevenness is what makes it sound like an object.</li>
  <li>Tall narrow peaks make whichever notes land on them jump out. If one note of a tune booms, lower that peak or make it wider.</li>
  <li>The overall level is turned down automatically by half the tallest boost, so switching the body on does not make the sound much louder.</li>
</ul>
`,
  ],
  [
    'wrong',
    'When it sounds wrong',
    `
<table class="wide">
  <tr><th>It sounds…</th><th>Usually because</th><th>Try</th></tr>
  <tr><td>Like a cheap keyboard</td><td>Nothing changes during the note</td><td>High fade; per-overtone fades; “Soft is duller”; a noise click at the start</td></tr>
  <tr><td>Right on one key, wrong on others</td><td>The recipe is fixed but real instruments have fixed resonances</td><td>A Body; Filter with “Follow pitch” partly up</td></tr>
  <tr><td>Harsh, fizzy</td><td>Too many strong high overtones</td><td>Darker; fewer overtones; Filter “Keep lows” around 5 kHz</td></tr>
  <tr><td>Dull, muffled</td><td>Not enough of them</td><td>Brighter; raise the Filter; “Presence” body</td></tr>
  <tr><td>Thin</td><td>Weak low overtones</td><td>Raise bars 1 and 2; Layers 2</td></tr>
  <tr><td>Muddy in chords</td><td>Too much low energy, detune or Room</td><td>Fewer layers; less Room; lower bar 1 slightly</td></tr>
  <tr><td>Out of tune with itself</td><td>Overtones off their multiples, or too much Stretch</td><td>Retune; Stretch to 0</td></tr>
  <tr><td>Out of tune in chords</td><td>Detune or vibrato too wide</td><td>Detune under 10 cents; vibrato under 20</td></tr>
  <tr><td>Clicky at the start</td><td>The loudness curve does not start at zero</td><td>First point at 0, rise of 2 ms or more</td></tr>
  <tr><td>Clicky at the end</td><td>Release too short</td><td>Release 30 ms or more</td></tr>
  <tr><td>Like an organ when it should not</td><td>Instant attack and a flat hold</td><td>Slower attack; a slight settle after the peak; vibrato after a delay</td></tr>
  <tr><td>Synthetic vibrato</td><td>It starts at once and is too regular</td><td>“Starts after” 0.25 s, “Fades in” 0.3 s, less depth</td></tr>
  <tr><td>Too quiet</td><td>A few short bars</td><td>Fill up, then Volume</td></tr>
  <tr><td>Distorted</td><td>Volume too high for a dense sound</td><td>Lower Volume; the app softens peaks but cannot hide them</td></tr>
  <tr><td>Crackly in big chords</td><td>Too many sine waves at once</td><td>Fewer overtones or layers</td></tr>
</table>
`,
  ],
  ['sources', 'Sources', '<p>The measurements and published recipes this manual draws on. Links open in your browser.</p><div id="source-list"></div>'],
];

export class Manual {
  constructor(app) {
    this.app = app;
    this.built = false;
    this.nav = h('div', { class: 'manual-nav' });
    this.body = h('div', { class: 'manual-body' });
    this.el = h('div', { class: 'view manual-view', hidden: true }, this.nav, this.body);
  }

  show() {
    if (!this.built) this.build();
  }

  go(id) {
    const el = this.body.querySelector('#m-' + id);
    if (el) el.scrollIntoView({ block: 'start' });
  }

  build() {
    this.built = true;
    const app = this.app;
    for (const [id, title, html] of SECTIONS) {
      this.nav.append(h('div', { class: 'item', data: { id }, onClick: () => this.go(id) }, title));
      const sec = h('section', { id: 'm-' + id });
      sec.innerHTML = keyText(`<h2>${title}</h2>${html}`);
      this.body.append(sec);
    }

    // recipes
    const list = this.body.querySelector('#recipe-list');
    let group = null;
    for (const r of recipes()) {
      if (r.group !== group) {
        group = r.group;
        list.append(h('h3', { class: 'group', text: group }));
        this.nav.append(h('div', { class: 'item sub', onClick: () => anchor.scrollIntoView({ block: 'start' }) }, group));
      }
      const anchor = list.lastChild.tagName === 'H3' ? list.lastChild : null;
      const play = r.play || 57;
      const card = h(
        'div',
        { class: 'recipe', data: { name: r.name } },
        h(
          'div',
          { class: 'recipe-head' },
          h('h4', { text: r.name }),
          h('span', { class: 'dim', text: `plays at ${pitchName(play)}` }),
          h('span', { class: 'grow' }),
          button('▶ Hear it', () => {
            const p = r.patch();
            app.hear(p, play, p.amp.sustain >= 0 ? 1.4 : 0.5);
          }),
          button('Add to my sounds', async () => {
            const p = await app.addSound(r.patch(), r.name);
            const near = [33, 45, 57, 69, 81].reduce((a, b) => (Math.abs(b - play) < Math.abs(a - play) ? b : a));
            app.testPitch = near;
            app.setView('sound');
            app.designer.testSel.value = String(near);
            toast(`Added “${p.name}”. Take it apart.`);
          }, { class: 'on' })
        ),
        h('p', { text: r.why }),
        h('ol', {}, r.steps.map((s) => h('li', { text: s }))),
        h('div', { class: 'srcs' }, 'Sources: ', r.sources.map((k, i) => [i ? ', ' : '', this.link(k, SOURCES[k][0])]))
      );
      list.append(card);
    }
    // fix group anchors (each nav item scrolls to its own heading)
    const heads = [...list.querySelectorAll('h3.group')];
    [...this.nav.querySelectorAll('.item.sub')].forEach((item, i) => {
      const fresh = item.cloneNode(true);
      fresh.addEventListener('click', () => heads[i].scrollIntoView({ block: 'start' }));
      item.replaceWith(fresh);
    });

    const src = this.body.querySelector('#source-list');
    src.append(h('ul', {}, Object.keys(SOURCES).map((k) => h('li', {}, this.link(k, SOURCES[k][0])))));

    for (const a of this.body.querySelectorAll('a.cite')) {
      const k = a.dataset.src;
      a.addEventListener('click', () => window.open(SOURCES[k][1], '_blank'));
    }
    for (const a of this.body.querySelectorAll('a[data-go]')) a.addEventListener('click', () => this.go(a.dataset.go));

    // highlight the section being read
    this.body.addEventListener('scroll', () => {
      const top = this.body.getBoundingClientRect().top + 40;
      let cur = SECTIONS[0][0];
      for (const [id] of SECTIONS) {
        const el = this.body.querySelector('#m-' + id);
        if (el.getBoundingClientRect().top <= top) cur = id;
      }
      for (const item of this.nav.querySelectorAll('.item')) item.classList.toggle('on', item.dataset.id === cur);
    });
    this.nav.firstChild.classList.add('on');
  }

  link(key, text) {
    return h('a', { text, title: SOURCES[key][1], onClick: () => window.open(SOURCES[key][1], '_blank') });
  }
}
