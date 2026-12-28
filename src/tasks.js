// The default task pool. Edit this list to match your house or yard!
// Each task says what to do and where to do it. The host can also change
// tasks and locations in the lobby, but only this list is kept for new games.
//
// This file is public. Locations with people's names in them are kept in a
// Cloudflare secret instead: see "Private locations" in the README. They are
// matched by task name, so if you rename such a task, update the secret too.
//
// A task with a `game` is finished by winning a minigame on the phone. The
// minigames are listed in MINIGAMES in public/app.js.
export const DEFAULT_TASKS = [
  { name: 'Shoot a free throw', location: 'Sport court' },
  { name: 'Score a 10 in shuffleboard', location: 'Basement' },
  { name: 'Crush a can', location: 'Garage' },
  { name: 'Go upside down in the hammock', location: 'Upstairs balcony' },
  { name: 'Hang up a towel', location: 'Downstairs balcony' },
  { name: 'Go fishing', location: 'End of the dock', game: 'fishing' },
  { name: 'Shuffle cards', location: 'Upstairs TV room' },
  { name: 'Hit the ping pong paddle with the ping pong ball from across the table', location: 'Ping pong room' },
  { name: 'Dip your feet in the hot tub', location: 'Hot tub' },
  { name: 'Sit in every empty rocking chair on the balcony', location: 'Upstairs balcony' },
  { name: 'Eat an ice cube', location: 'Kitchen' },
  { name: 'Check the mailbox for mail', location: 'Front driveway' },
  { name: 'Pick weeds', location: 'Front driveway' },
  { name: 'Make a sand castle', location: 'Sand dune behind the pool' },
  { name: 'Shout "Echooooo" from the rooftop', location: 'Roof deck' },
  { name: 'Roll all 6 numbers with one die', location: 'TV Room' },
  { name: 'Swap conch shells', location: 'Sand dune behind the pool' },
  { name: "Measure your height (don't actually write on the door)", location: 'Basement' },
  { name: 'Examine kayaks', location: 'Basement' },
  { name: 'Compare ladder sizes', location: 'Non-sport court side of house' },
  { name: 'Open and close all three pool gates', location: 'Pool' },
  { name: 'Open pool temperature reader that says "Does Not Work"', location: 'Lower balcony' },
  { name: 'Hang on stairs and climb up and down 5 stairs like this', location: 'Front entrance' },
  { name: `Listen to "Rockin' Around the Christmas Tree"`, location: 'Front entrance' },
  { name: 'Fold a towel', location: 'Laundry room' },
  { name: 'Go around the house outside once', location: 'Outside' },
  { name: 'Count stairs', location: 'Pool/Balcony' },
  { name: 'Put on a santa hat from garage', location: 'Garage' },
  { name: 'Count screwdrivers', location: 'Basement workbench' },
  { name: 'Count trees in front yard', location: 'Front balcony' },
  { name: 'Count buoys on buoy bunch', location: 'Front of dock' },
  { name: 'Deliver a monologue', location: 'Front balcony' },
  { name: 'Do 10 5lb bicep curls each arm', location: 'Upstairs bedroom' },
  { name: "Count the chemicals (don't touch)", location: 'Laundry room' },
  { name: 'Do 5 pushups', location: 'Front driveway' },
  { name: 'Pet elephant', location: 'Front door' },
  { name: 'Count posts on dock', location: 'Dock' },
  { name: 'Philosophize and look at horizon', location: 'Dock' },
  { name: 'Examine spigots', location: 'Non-sport court side of house' },
  { name: 'Walk all the lines on the sport court', location: 'Sport court' },
];
