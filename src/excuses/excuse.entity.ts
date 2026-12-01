import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('excuses')
export class Excuse {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'text' })
  text!: string;

  @Column({ type: 'int', default: 0 })
  votes!: number;

  @CreateDateColumn()
  createdAt!: Date;
}
