import { ApiProperty } from '@nestjs/swagger';

export class Standing {
  @ApiProperty({
    type: 'integer',
    nullable: true,
    example: 3,
    description: 'Unique position, null until the player has points',
  })
  rank!: number | null;

  @ApiProperty({ example: 'alice' })
  playerId!: string;

  @ApiProperty({ type: 'integer', example: 100 })
  points!: number;
}

export class Leaderboard {
  @ApiProperty({ type: [Standing], description: 'Up to 100 best players' })
  top!: Standing[];

  @ApiProperty({
    type: Standing,
    description: 'The player from the X-Player-Id header',
  })
  player!: Standing;
}
