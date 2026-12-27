// The default task pool. Edit this list to match your house or yard!
// Each task says what to do and where to do it. The host can also change
// tasks and locations in the lobby, but only this list is kept for new games.
//
// A task with a `game` is finished by winning a minigame on the phone. The
// minigames are listed in MINIGAMES in public/app.js.
export const DEFAULT_TASKS = [
  { name: 'Shoot a free throw', location: 'Sport court' },
  { name: 'Play shuffleboard', location: 'Basement' },
  { name: 'Crush a can', location: 'Garage' },
  { name: 'Go upside down in the hammock', location: 'Upstairs balcony' },
  { name: 'Hang up a towel', location: 'Downstairs balcony' },
  { name: 'Go fishing', location: 'End of the dock', game: 'fishing' },
  { name: 'Shuffle cards', location: 'Upstairs TV room' },
  { name: 'Hit the ping pong paddle', location: 'Ping pong room' },
  { name: 'Dip your feet in the hot tub', location: 'Hot tub' },
  { name: 'Transfer a noodle across the pool', location: 'Pool' },
  { name: 'Sit in every chair on the balcony', location: 'Upstairs balcony' },
  { name: 'Melt an ice cube', location: 'Kitchen' },
  { name: 'Throw a pool toy from the roof into the pool', location: 'Roof deck' },
  { name: 'Check the mailbox for mail', location: 'Front driveway' },
  { name: 'Pick some weeds', location: 'Front driveway' },
  { name: 'Make a sand castle', location: 'Sand dune behind the pool' },
];
