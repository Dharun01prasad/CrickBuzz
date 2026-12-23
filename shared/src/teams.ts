import type { PlayerInfo, TeamInfo } from './types.js';

// Fictional sides and players. Any resemblance to real people is accidental.
// Order = batting order. The last five are the bowling attack (see bowlersOf).

function squad(list: Array<[string, PlayerInfo['role']]>): PlayerInfo[] {
  return list.map(([name, role]) => ({ name, role }));
}

export const TEAM_POOL: TeamInfo[] = [
  {
    id: 'mum',
    name: 'Mumbai Monsoon',
    short: 'MUM',
    color: '#2F6BFF',
    players: squad([
      ['Aarav Kulkarni', 'bat'],
      ['Ishaan Desai', 'bat'],
      ['Kabir Malhotra', 'bat'],
      ['Reyansh Pillai', 'wk'],
      ['Tanmay Bhosale', 'ar'],
      ['Devansh Nair', 'ar'],
      ['Omkar Patil', 'ar'],
      ['Faizan Qureshi', 'bowl'],
      ['Harsh Vartak', 'bowl'],
      ['Neel Sawant', 'bowl'],
      ['Yuvan Gokhale', 'bowl'],
    ]),
  },
  {
    id: 'che',
    name: 'Chennai Cyclones',
    short: 'CHE',
    color: '#F2B705',
    players: squad([
      ['Vikram Raghavan', 'bat'],
      ['Arjun Subramani', 'bat'],
      ['Sai Venkatesh', 'bat'],
      ['Karthik Elango', 'wk'],
      ['Mithran Iyer', 'ar'],
      ['Bharath Sekar', 'ar'],
      ['Nithin Mohandas', 'ar'],
      ['Gokul Anand', 'bowl'],
      ['Pradeep Murali', 'bowl'],
      ['Harini Prasath', 'bowl'],
      ['Selvan Durai', 'bowl'],
    ]),
  },
  {
    id: 'kol',
    name: 'Kolkata Comets',
    short: 'KOL',
    color: '#7B3FE4',
    players: squad([
      ['Ritam Banerjee', 'bat'],
      ['Sayan Ghoshal', 'bat'],
      ['Debjit Mitra', 'bat'],
      ['Anirban Dutta', 'wk'],
      ['Sourav Majhi', 'ar'],
      ['Pritam Sen', 'ar'],
      ['Arko Basu', 'ar'],
      ['Tuhin Sarkar', 'bowl'],
      ['Rajdeep Halder', 'bowl'],
      ['Subho Pal', 'bowl'],
      ['Indranil Roy', 'bowl'],
    ]),
  },
  {
    id: 'del',
    name: 'Delhi Daredrift',
    short: 'DEL',
    color: '#E5484D',
    players: squad([
      ['Rohan Khatri', 'bat'],
      ['Parth Sehgal', 'bat'],
      ['Aman Bedi', 'bat'],
      ['Kunal Ahuja', 'wk'],
      ['Jatin Grover', 'ar'],
      ['Mehul Chawla', 'ar'],
      ['Sarthak Bhalla', 'ar'],
      ['Varun Talwar', 'bowl'],
      ['Ekansh Dhillon', 'bowl'],
      ['Lakshay Rana', 'bowl'],
      ['Nakul Arora', 'bowl'],
    ]),
  },
  {
    id: 'hyd',
    name: 'Hyderabad Hawks',
    short: 'HYD',
    color: '#FF7A1A',
    players: squad([
      ['Abhiram Reddy', 'bat'],
      ['Sriram Kondapalli', 'bat'],
      ['Tarun Goud', 'bat'],
      ['Vamsi Chowdary', 'wk'],
      ['Imran Siddiqui', 'ar'],
      ['Charan Mudiraj', 'ar'],
      ['Nikhil Varma', 'ar'],
      ['Shoaib Baig', 'bowl'],
      ['Ravi Kandula', 'bowl'],
      ['Manoj Yadagiri', 'bowl'],
      ['Pavan Kalluri', 'bowl'],
    ]),
  },
  {
    id: 'blr',
    name: 'Bengaluru Bolts',
    short: 'BLR',
    color: '#12A594',
    players: squad([
      ['Chirag Hegde', 'bat'],
      ['Samarth Gowda', 'bat'],
      ['Adithya Rao', 'bat'],
      ['Pranav Shetty', 'wk'],
      ['Darshan Kamath', 'ar'],
      ['Manish Bhat', 'ar'],
      ['Vinay Acharya', 'ar'],
      ['Shreyas Nayak', 'bowl'],
      ['Girish Karanth', 'bowl'],
      ['Akshay Puttaswamy', 'bowl'],
      ['Ullas Shenoy', 'bowl'],
    ]),
  },
];

export const VENUES = [
  'Marine Drive Oval, Mumbai',
  'Coromandel Park, Chennai',
  'Hooghly Grounds, Kolkata',
  'Yamuna Stadium, Delhi',
  'Deccan Arena, Hyderabad',
  'Cubbon Park Stadium, Bengaluru',
];

/** The five frontline bowlers, used in rotation. */
export function bowlersOf(team: TeamInfo): string[] {
  return team.players.slice(6).map((p) => p.name);
}

/** Wicket-keeper (fielder for stumpings). */
export function keeperOf(team: TeamInfo): string {
  return (team.players.find((p) => p.role === 'wk') ?? team.players[3]).name;
}
