import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateExcuseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  text!: string;
}
